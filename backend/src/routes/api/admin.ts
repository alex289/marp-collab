import { Hono } from "hono";
import z from "zod";
import { listProjectsWithUsage, transferProjectOwnership } from "../../admin/projects.ts";
import { changeUserRole, deleteUserWithProjects, listUsersWithUsage } from "../../admin/users.ts";
import { USER_ROLES } from "../../db/models/user.ts";
import { auditLog } from "../../helpers/audit-log.ts";
import { requireAdmin } from "../../middleware/require-admin-middleware.ts";
import type { HonoVariables } from "../../types.ts";

const roleSchema = z.object({ role: z.enum(USER_ROLES) });

const transferSchema = z.object({
	newOwnerId: z.string().min(1),
	keepPreviousOwnerAsCollaborator: z.boolean().default(false),
});

const userFailures = {
	"not-found": { status: 404, error: "User not found" },
	"last-admin": { status: 409, error: "The last administrator cannot be demoted or deleted" },
	deleting: { status: 409, error: "This user is already being deleted" },
	"project-busy": {
		status: 409,
		error: "One of this user's projects is syncing with Git. Try again shortly.",
	},
} as const;

const transferFailures = {
	"project-not-found": { status: 404, error: "Project not found" },
	"owner-not-found": { status: 404, error: "New owner not found" },
	"same-owner": { status: 400, error: "This user already owns the project" },
	"project-busy": {
		status: 409,
		error: "This project is syncing with Git or being modified. Try again shortly.",
	},
} as const;

const app = new Hono<{ Variables: HonoVariables }>();

app.use(async (c, next) => {
	c.header("Cache-Control", "no-store");
	await next();
});
app.use(requireAdmin);

app.get("/users", async (c) => c.json({ users: await listUsersWithUsage() }));

app.patch("/users/:userId/role", async (c) => {
	const parsed = roleSchema.safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) {
		return c.json({ error: z.prettifyError(parsed.error) }, 400);
	}

	const actorId = c.get("user")!.id;
	const userId = c.req.param("userId");
	const { role } = parsed.data;
	const result = changeUserRole(actorId, userId, role);
	if (!result.ok) {
		if (result.reason === "self") {
			return c.json({ error: "You cannot demote yourself" }, 400);
		}
		const { status, error } = userFailures[result.reason];
		return c.json({ error }, status);
	}
	auditLog({
		event: "admin.user.role_changed",
		outcome: "success",
		actorUserId: actorId,
		targetType: "user",
		targetId: userId,
		detail: { role },
	});
	return c.json({ success: true });
});

app.delete("/users/:userId", async (c) => {
	const actorId = c.get("user")!.id;
	const userId = c.req.param("userId");
	const result = await deleteUserWithProjects(actorId, userId);
	if (!result.ok) {
		if (result.reason === "self") {
			return c.json({ error: "You cannot delete yourself" }, 400);
		}
		const { status, error } = userFailures[result.reason];
		return c.json({ error }, status);
	}
	auditLog({
		event: "admin.user.deleted",
		outcome: "success",
		actorUserId: actorId,
		targetType: "user",
		targetId: userId,
	});
	return c.json({ success: true });
});

app.get("/projects", async (c) => c.json({ projects: await listProjectsWithUsage() }));

app.post("/projects/:projectId/transfer", async (c) => {
	const parsed = transferSchema.safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) {
		return c.json({ error: z.prettifyError(parsed.error) }, 400);
	}

	const projectId = c.req.param("projectId");
	const result = transferProjectOwnership({ projectId, ...parsed.data });
	if (!result.ok) {
		const { status, error } = transferFailures[result.reason];
		return c.json({ error }, status);
	}
	auditLog({
		event: "admin.project.transferred",
		outcome: "success",
		actorUserId: c.get("user")!.id,
		targetType: "project",
		targetId: projectId,
		detail: {
			newOwnerId: parsed.data.newOwnerId,
			previousOwnerKept: parsed.data.keepPreviousOwnerAsCollaborator,
		},
	});
	return c.json({ success: true });
});

export default app;
