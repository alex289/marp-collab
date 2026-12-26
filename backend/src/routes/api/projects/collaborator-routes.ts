import { Hono } from "hono";
import z from "zod";
import {
	getProjectOwnerByProjectId,
	searchCollaboratorCandidates,
} from "../../../db/models/project-collaborator.ts";
import {
	addProjectCollaborator,
	listProjectCollaborators,
	removeProjectCollaborator,
	updateProjectCollaborator,
} from "../../../projects/collaborator-membership.ts";
import {
	requireProjectOwner,
	type ProjectRouteVariables,
} from "../../../middleware/project-access-middleware.ts";

const addCollaboratorSchema = z.object({
	email: z.string().trim().email(),
	readOnly: z.boolean().default(false),
});

const updateCollaboratorSchema = z.object({
	readOnly: z.boolean(),
});

const searchCandidatesSchema = z.string().trim().min(2).max(254);

const app = new Hono<{ Variables: ProjectRouteVariables }>();

app.get("/:projectId/collaborators", (c) => {
	const { projectId } = c.req.param();
	const owner = getProjectOwnerByProjectId(projectId);
	if (!owner) {
		return c.json({ error: "Project not found" }, 404);
	}

	return c.json({ owner, collaborators: listProjectCollaborators(projectId) });
});

// Every signed-in user owns a project, so candidate search can reach every user's name and email.
const CANDIDATE_SEARCHES_PER_MINUTE = 30;
const candidateSearches = new Map<string, number[]>();

function allowCandidateSearch(userId: string, now = Date.now()): boolean {
	const recent = (candidateSearches.get(userId) ?? []).filter((time) => now - time < 60_000);
	if (recent.length >= CANDIDATE_SEARCHES_PER_MINUTE) {
		candidateSearches.set(userId, recent);
		return false;
	}
	recent.push(now);
	candidateSearches.set(userId, recent);
	if (candidateSearches.size > 10_000) {
		for (const [key, times] of candidateSearches) {
			if (times.every((time) => now - time >= 60_000)) {
				candidateSearches.delete(key);
			}
		}
	}
	return true;
}

app.get("/:projectId/collaborators/candidates", requireProjectOwner, (c) => {
	if (!allowCandidateSearch(c.get("user")!.id)) {
		return c.json({ error: "Too many searches. Try again in a minute." }, 429);
	}
	const query = searchCandidatesSchema.safeParse(c.req.query("q"));
	if (!query.success) {
		return c.json({ error: "Enter between 2 and 254 characters to search" }, 400);
	}

	c.header("Cache-Control", "no-store");
	return c.json(searchCollaboratorCandidates(c.req.param("projectId"), query.data));
});

app.post("/:projectId/collaborators", requireProjectOwner, async (c) => {
	const { projectId } = c.req.param();

	const body = await c.req.json();
	const parseResult = addCollaboratorSchema.safeParse(body);
	if (!parseResult.success) {
		return c.json({ error: z.prettifyError(parseResult.error) }, 400);
	}

	const result = addProjectCollaborator({
		projectId,
		actorUserId: c.get("user")!.id,
		email: parseResult.data.email,
		readOnly: parseResult.data.readOnly,
	});
	if (!result.ok && result.reason === "user-not-found") {
		return c.json({ error: "User with that email not found" }, 404);
	}
	if (!result.ok && result.reason === "already-collaborator") {
		return c.json({ error: "User is already a collaborator" }, 400);
	}
	return c.json({ success: true });
});

app.patch("/:projectId/collaborators/:userId", requireProjectOwner, async (c) => {
	const { projectId, userId } = c.req.param();

	const body = await c.req.json();
	const parseResult = updateCollaboratorSchema.safeParse(body);
	if (!parseResult.success) {
		return c.json({ error: z.prettifyError(parseResult.error) }, 400);
	}

	const result = updateProjectCollaborator({
		projectId,
		actorUserId: c.get("user")!.id,
		userId,
		readOnly: parseResult.data.readOnly,
	});
	if (!result.ok && result.reason === "collaborator-not-found") {
		return c.json({ error: "Collaborator not found" }, 404);
	}
	return c.json({ success: true });
});

app.delete("/:projectId/collaborators/:userId", requireProjectOwner, (c) => {
	const { projectId, userId } = c.req.param();

	removeProjectCollaborator({
		projectId,
		actorUserId: c.get("user")!.id,
		userId,
	});

	return c.json({ success: true });
});

export default app;
