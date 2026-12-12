import { beginProjectWrite } from "../projects/project-operations.ts";
import { createMiddleware } from "hono/factory";
import { getProjectAccess, type ProjectAccess } from "../projects/access-policy.ts";
import type { HonoVariables } from "../types.ts";

export type ProjectRouteVariables = HonoVariables & {
	projectAccess: ProjectAccess;
};

type ProjectRouteEnvironment = {
	Variables: ProjectRouteVariables;
};

export const requireProjectAccess = createMiddleware<ProjectRouteEnvironment>(async (c, next) => {
	const projectId = c.req.param("projectId");
	if (!projectId) {
		return c.json({ error: "Project not found or access denied" }, 403);
	}

	// Asset tokens are used for access to project assets from sandboxed iframes
	if (c.get("assetTokenProjectId") === projectId) {
		const tokenUserId = c.get("assetTokenUserId");
		if (!tokenUserId || !getProjectAccess(projectId, tokenUserId)) {
			return c.json({ error: "Project not found or access denied" }, 403);
		}
		c.set("projectAccess", { isOwner: false, readOnly: true });
		await next();
		return;
	}

	const user = c.get("user");
	if (!user) {
		return c.json({ error: "Unauthorized" }, 401);
	}

	const access = getProjectAccess(projectId, user.id);
	if (!access) {
		return c.json({ error: "Project not found or access denied" }, 403);
	}

	c.set("projectAccess", access);
	await next();
});

export const requireProjectWriteAccess = createMiddleware<ProjectRouteEnvironment>(
	async (c, next) => {
		if (c.get("projectAccess").readOnly) {
			return c.json({ error: "You do not have write access to this project" }, 403);
		}

		const release = beginProjectWrite(c.req.param("projectId")!);
		if (!release) {
			return c.json({ error: "This project is syncing with Git" }, 409);
		}

		try {
			await next();
		} finally {
			release();
		}
	},
);

export const requireProjectOwner = createMiddleware<ProjectRouteEnvironment>(async (c, next) => {
	if (!c.get("projectAccess").isOwner) {
		return c.json({ error: "Only the project owner can perform this action" }, 403);
	}

	await next();
});
