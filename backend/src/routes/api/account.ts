import { Hono } from "hono";
import { auth } from "../../auth.ts";
import { getMcpClientsByUserId, revokeMcpClient } from "../../db/models/mcp-client.ts";
import { findEndedSessionIds, getActiveUserSessions } from "../../db/models/session.ts";
import { getUserStorageUsage, userStorageLimitBytes } from "../../projects/storage-quota.ts";
import type { HonoVariables } from "../../types.ts";

const app = new Hono<{ Variables: HonoVariables }>();

app.use(async (c, next) => {
	c.header("Cache-Control", "no-store");
	const session = c.get("session");
	// The cookie cache accepts a session for up to a minute after it was revoked, which would let a
	// signed-out device revoke the others.
	if (!c.get("user") || !session || findEndedSessionIds([session.id]).length > 0) {
		return c.json({ error: "Unauthorized" }, 401);
	}
	await next();
});

app.get("/storage", async (c) => {
	return c.json({
		usedBytes: await getUserStorageUsage(c.get("user")!.id),
		limitBytes: userStorageLimitBytes(),
	});
});

app.get("/sessions", (c) => {
	const currentSessionId = c.get("session")!.id;
	const sessions = getActiveUserSessions(c.get("user")!.id).map(
		({ token: _token, ...session }) => ({
			...session,
			isCurrent: session.id === currentSessionId,
		}),
	);
	return c.json({ sessions });
});

// Better Auth runs the session delete hooks, which close collab connections and revoke the MCP
// tokens bound to the session.
app.delete("/sessions/:sessionId", async (c) => {
	const sessionId = c.req.param("sessionId");
	if (sessionId === c.get("session")!.id) {
		return c.json({ error: "Log out to end your current session" }, 400);
	}
	const session = getActiveUserSessions(c.get("user")!.id).find(({ id }) => id === sessionId);
	if (!session) {
		return c.json({ error: "Session not found" }, 404);
	}
	await auth.api.revokeSession({ headers: c.req.raw.headers, body: { token: session.token } });
	return c.json({ success: true });
});

app.delete("/sessions", async (c) => {
	await auth.api.revokeOtherSessions({ headers: c.req.raw.headers });
	return c.json({ success: true });
});

app.get("/mcp-clients", (c) => {
	return c.json({ clients: getMcpClientsByUserId(c.get("user")!.id) });
});

app.delete("/mcp-clients/:clientId", (c) => {
	if (!revokeMcpClient(c.get("user")!.id, c.req.param("clientId"))) {
		return c.json({ error: "MCP client not found" }, 404);
	}
	return c.json({ success: true });
});

export default app;
