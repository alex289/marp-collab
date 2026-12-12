import { createMiddleware } from "hono/factory";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Rejects cross-origin writes and WebSocket upgrades, which `SameSite=Lax` cookies do not fully
 * cover. Requests without browser metadata (scripts, tests) carry no ambient cookies and pass.
 */
export function sameOriginMiddleware(appUrl: string) {
	const appOrigin = new URL(appUrl).origin;
	return createMiddleware(async (c, next) => {
		const isWebSocket = c.req.header("upgrade")?.toLowerCase() === "websocket";
		if (!isWebSocket && SAFE_METHODS.has(c.req.method)) {
			await next();
			return;
		}

		const origin = c.req.header("origin");
		const fetchSite = c.req.header("sec-fetch-site");
		const crossOrigin =
			origin !== undefined
				? origin !== appOrigin
				: fetchSite !== undefined && fetchSite !== "same-origin" && fetchSite !== "none";
		if (crossOrigin) {
			return c.json({ error: "Cross-origin request blocked" }, 403);
		}
		await next();
	});
}
