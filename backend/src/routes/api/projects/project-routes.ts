import { beginProjectRepositoryOperation } from "../../../projects/project-operations.ts";
import { Hono } from "hono";
import z from "zod";
import {
	deleteProject,
	getProjectsByOwnerId,
	ProjectFolderNotFoundError,
	setProjectFolder,
	updateProject,
} from "../../../db/models/project.ts";
import { getProjectFoldersByOwnerId } from "../../../db/models/project-folder.ts";
import { getCollaborationsByUserId } from "../../../db/models/project-collaborator.ts";
import { getProjectAuthorization, getProjectWithAccess } from "../../../projects/access-policy.ts";
import { provisionProjectFromTemplate } from "../../../projects/project-provisioning.ts";
import type { HonoVariables } from "../../../types.ts";
import {
	DEFAULT_PROJECT_TEMPLATE,
	PROJECT_TEMPLATE_IDS,
} from "../../../../../shared/project-templates.ts";
import { projectFolderInput, projectNameAndFolderInput } from "./project-folder-schema.ts";
import { projectNameInput } from "./project-name-schema.ts";
import { deleteProjectDirectory } from "../../../projects/storage.ts";
import { invalidateProjectStorageUsage } from "../../../projects/storage-quota.ts";
import { auditLog } from "../../../helpers/audit-log.ts";
import { closeProjectDocuments } from "../../../collab/project-events.ts";

const createProjectSchema = projectNameAndFolderInput.extend({
	template: z.enum(PROJECT_TEMPLATE_IDS).default(DEFAULT_PROJECT_TEMPLATE),
});

const app = new Hono<{ Variables: HonoVariables }>();

app.get("/", (c) => {
	const user = c.get("user");
	if (!user) {
		return c.json({ error: "Unauthorized" }, 401);
	}

	const ownedProjects = getProjectsByOwnerId(user.id);
	const sharedProjects = getCollaborationsByUserId(user.id);
	const folders = getProjectFoldersByOwnerId(user.id);

	return c.json({ projects: ownedProjects, sharedProjects, folders });
});

app.post("/", async (c) => {
	const user = c.get("user");
	if (!user) {
		return c.json({ error: "Unauthorized" }, 401);
	}

	const body = await c.req.json();
	const parseResult = createProjectSchema.safeParse(body);
	if (!parseResult.success) {
		return c.json({ error: z.prettifyError(parseResult.error) }, 400);
	}

	const { name, folderId, template } = parseResult.data;
	try {
		const projectId = await provisionProjectFromTemplate(
			{ name, ownerId: user.id, folderId },
			template,
			user.name ?? "Unknown Author",
		);
		return c.json({ projectId });
	} catch (error) {
		if (error instanceof ProjectFolderNotFoundError) {
			return c.json({ error: error.message }, 404);
		}
		throw error;
	}
});

app.get("/:projectId", (c) => {
	const user = c.get("user");
	if (!user) {
		return c.json({ error: "Unauthorized" }, 401);
	}

	const { projectId } = c.req.param();

	const resolved = getProjectWithAccess(projectId, user.id);
	if (!resolved) {
		return c.json({ error: "Project not found or access denied" }, 403);
	}
	const { folderId, ...project } = resolved.project;

	return c.json({
		project,
		isOwner: resolved.access.isOwner,
		readOnly: resolved.access.readOnly,
		folderId: resolved.access.isOwner ? folderId : null,
	});
});

app.patch("/:projectId", async (c) => {
	const user = c.get("user");
	if (!user) {
		return c.json({ error: "Unauthorized" }, 401);
	}

	const { projectId } = c.req.param();

	const authorization = getProjectAuthorization(projectId, user.id, "manage");
	if (!authorization.allowed) {
		return c.json({ error: "Project not found or access denied" }, 403);
	}

	const body = await c.req.json();
	const parseResult = projectNameInput.safeParse(body);
	if (!parseResult.success) {
		return c.json({ error: z.prettifyError(parseResult.error) }, 400);
	}

	updateProject({ id: projectId, name: parseResult.data.name });

	return c.json({ success: true });
});

app.patch("/:projectId/folder", async (c) => {
	const user = c.get("user");
	if (!user) {
		return c.json({ error: "Unauthorized" }, 401);
	}

	const { projectId } = c.req.param();
	const authorization = getProjectAuthorization(projectId, user.id, "manage");
	if (!authorization.allowed) {
		return c.json({ error: "Project not found or access denied" }, 403);
	}

	const result = projectFolderInput.safeParse(await c.req.json().catch(() => null));
	if (!result.success) {
		return c.json({ error: z.prettifyError(result.error) }, 400);
	}

	const updated = setProjectFolder(projectId, user.id, result.data.folderId);
	if (updated.changes === 0) {
		return c.json({ error: "Folder or presentation not found" }, 404);
	}
	return c.json({ success: true });
});

app.delete("/:projectId", async (c) => {
	const user = c.get("user");
	if (!user) {
		return c.json({ error: "Unauthorized" }, 401);
	}

	const { projectId } = c.req.param();

	const authorization = getProjectAuthorization(projectId, user.id, "manage");
	if (!authorization.allowed) {
		return c.json({ error: "Project not found or you don't have permission to delete it" }, 404);
	}

	const release = beginProjectRepositoryOperation(projectId);
	if (!release) {
		return c.json({ error: "This project is syncing with Git" }, 409);
	}

	try {
		await deleteProjectDirectory(projectId);
		invalidateProjectStorageUsage(projectId);

		const deleteResult = deleteProject(projectId, user.id);
		if (deleteResult.changes === 0) {
			return c.json({ error: "Project not found or you don't have permission to delete it" }, 404);
		}
		auditLog({
			event: "project.deleted",
			outcome: "success",
			actorUserId: user.id,
			targetType: "project",
			targetId: projectId,
		});
		// Open editors would otherwise keep sharing the deleted project's documents.
		closeProjectDocuments(projectId);

		return c.json({ success: true });
	} finally {
		release();
	}
});

export default app;
