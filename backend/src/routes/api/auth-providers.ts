import { Hono } from "hono";
import type { HonoVariables } from "../../types.ts";
import { getPublicProviderInfo } from "../../auth/config.ts";

const app = new Hono<{ Variables: HonoVariables }>();

app.get("/", (c) => {
	c.header("Cache-Control", "public, max-age=300");
	return c.json({
		providers: getPublicProviderInfo(),
	});
});

export default app;
