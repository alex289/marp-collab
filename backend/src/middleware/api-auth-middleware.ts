import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { auth } from "../auth.ts";
import type { HonoVariables } from "../types.ts";
import { verifyAssetToken } from "../helpers/asset-token.ts";

function getAssetTokenAccess(
	c: Context<{ Variables: HonoVariables }>,
): { projectId: string; userId: string } | undefined {
	if (c.req.method !== "GET") {
		return undefined;
	}

	if (!c.req.path.startsWith("/api/v1/projects/") || !c.req.path.includes("/files/")) {
		return undefined;
	}

	const token = c.req.query("token");
	if (!token) {
		return undefined;
	}

	let projectId: string;
	try {
		projectId = decodeURIComponent(c.req.path.split("/")[4] ?? "");
	} catch {
		return undefined;
	}

	const userId = verifyAssetToken(token, projectId);
	return userId ? { projectId, userId } : undefined;
}

/**
 * Requires a session cookie on every /api/* route except the public ones and
 * file downloads that carry a valid asset token.
 */
export const apiAuthMiddleware = createMiddleware<{ Variables: HonoVariables }>(async (c, next) => {
	if (
		c.req.path.startsWith("/api/v1/auth/") ||
		c.req.path.startsWith("/api/v1/health") ||
		c.req.path === "/api/v1/auth-providers"
	) {
		return next();
	}

	const assetTokenAccess = getAssetTokenAccess(c);
	if (assetTokenAccess) {
		c.set("assetTokenProjectId", assetTokenAccess.projectId);
		c.set("assetTokenUserId", assetTokenAccess.userId);
		return next();
	}

	const { headers, response: session } = await auth.api.getSession({
		headers: c.req.raw.headers,
		returnHeaders: true,
	});
	// Forward Better Auth cookie refreshes (including session_data cookieCache) to the client.
	for (const cookie of headers.getSetCookie()) {
		c.header("Set-Cookie", cookie, { append: true });
	}
	if (!session) {
		return c.json({ error: "Unauthorized" }, 401);
	}

	c.set("user", session.user);
	c.set("session", session.session);
	await next();
});
