import { createMiddleware } from "hono/factory";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * The API authenticates with a cookie, so `SameSite=Lax` is the only thing stopping other pages
 * from sending writes or opening the collab WebSocket. That does not cover same-site pages (for
 * example a sibling subdomain), and `c.req.json()` also parses simple `text/plain` form posts.
 * Browsers always send `Origin` on these requests, so require it to be the app's own origin.
 * Requests without browser metadata (scripts, tests) carry no ambient cookies and pass.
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
