import { createMiddleware } from "hono/factory";

/** Hono answers HEAD with the GET handler and drops the body, which would keep its file open. */
export const headRequestMiddleware = createMiddleware(async (c, next) => {
	await next();
	if (c.req.method === "HEAD") {
		await c.res.body?.cancel();
	}
});
