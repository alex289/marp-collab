import { Hono } from "hono";
import { db } from "../../db/db.ts";
import { logger } from "../../helpers/logger.ts";

// A bare `select 1` never reads the database file.
const readSchema = db.prepare("select 1 from sqlite_master limit 1");

const app = new Hono();

app.get("/", (c) => {
	try {
		readSchema.get();
		return c.json({ ok: true });
	} catch (error) {
		logger.error(error, "Database health check failed");
		return c.json({ ok: false }, 503);
	}
});

export default app;
