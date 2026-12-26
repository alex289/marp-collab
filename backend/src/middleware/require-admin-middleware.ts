import { createMiddleware } from "hono/factory";
import { getUserRole } from "../db/models/user.ts";
import type { HonoVariables } from "../types.ts";

export const requireAdmin = createMiddleware<{ Variables: HonoVariables }>(async (c, next) => {
	const user = c.get("user");
	if (!user) {
		return c.json({ error: "Unauthorized" }, 401);
	}
	// The session's role can come from the cookie cache, which outlives a demotion by up to a minute.
	if (getUserRole(user.id) !== "admin") {
		return c.json({ error: "Administrator access required" }, 403);
	}
	await next();
});
