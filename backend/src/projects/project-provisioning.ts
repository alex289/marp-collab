import { randomUUID } from "node:crypto";
import type { ProjectTemplateId } from "../../../shared/project-templates.ts";
import { createProject, type NewProject } from "../db/models/project.ts";
import { auditLog } from "../helpers/audit-log.ts";
import { logger } from "../helpers/logger.ts";
import { importProjectFromZip } from "./project-import.ts";
import { seedProjectFromTemplate } from "./project-templates.ts";
import { assertUserStorageAvailable, withUserStorage } from "./storage-quota.ts";
import {
	commitStagedProjectDirectory,
	deleteProjectDirectory,
	getProjectContentUsage,
} from "./storage.ts";

type ProjectToProvision = Omit<NewProject, "id">;

/** Runs `publish` once the staged content may be published; throws to refuse it. */
type PublishGuard = (stagingId: string, publish: () => Promise<void>) => Promise<void>;

async function provisionProject(
	project: ProjectToProvision,
	initializeContent: (stagingId: string) => Promise<unknown>,
	guardPublish: PublishGuard = (_stagingId, publish) => publish(),
): Promise<string> {
	const projectId = randomUUID();
	const stagingId = `staging-${projectId}`;
	let directoryId = stagingId;
	try {
		await initializeContent(stagingId);
		await guardPublish(stagingId, async () => {
			await commitStagedProjectDirectory(stagingId, projectId);
			directoryId = projectId;
			createProject({ ...project, id: projectId });
		});
		return projectId;
	} catch (error) {
		try {
			await deleteProjectDirectory(directoryId);
		} catch (cleanupError) {
			logger.error({ err: cleanupError, directoryId }, "Failed to clean up unpublished project");
		}
		throw error;
	}
}

export async function provisionProjectFromTemplate(
	project: ProjectToProvision,
	template: ProjectTemplateId,
	author: string,
): Promise<string> {
	const projectId = await provisionProject(project, (stagingId) =>
		seedProjectFromTemplate(stagingId, template, project.name, author),
	);
	auditLog({
		event: "project.created",
		outcome: "success",
		actorUserId: project.ownerId,
		targetType: "project",
		targetId: projectId,
		detail: { template },
	});
	return projectId;
}

/**
 * `maxTotalBytes` only refuses an archive early. Other writes can use the space meanwhile, so the
 * staged files are checked against the quota again under the owner's storage lock.
 */
export async function provisionProjectFromZip(
	project: ProjectToProvision,
	zipData: Uint8Array,
	maxTotalBytes?: number,
): Promise<string> {
	const projectId = await provisionProject(
		project,
		(stagingId) => importProjectFromZip(stagingId, zipData, maxTotalBytes),
		(stagingId, publish) =>
			withUserStorage(project.ownerId, async () => {
				const { totalBytes } = await getProjectContentUsage(stagingId);
				await assertUserStorageAvailable(project.ownerId, totalBytes);
				await publish();
			}),
	);
	auditLog({
		event: "project.imported",
		outcome: "success",
		actorUserId: project.ownerId,
		targetType: "project",
		targetId: projectId,
	});
	return projectId;
}
