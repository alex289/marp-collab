import { after, before, test } from "node:test";
import { deepEqual, equal } from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";

let tempDir: string;
let app: Hono;
let db: typeof import("../../db/db.ts").db;

before(async () => {
	tempDir = await mkdtemp(join(tmpdir(), "marp-health-"));
	process.env.DATA_PATH = tempDir;
	({ db } = await import("../../db/db.ts"));
	const { default: healthRouter } = await import("./health.ts");
	app = new Hono().route("/api/v1/health", healthRouter);
});

after(async () => {
	db.close();
	await rm(tempDir, { recursive: true, force: true });
	delete process.env.DATA_PATH;
});

test("reports healthy while the database answers", async () => {
	const response = await app.request("/api/v1/health");

	equal(response.status, 200);
	deepEqual(await response.json(), { ok: true });
});

test("reports 503 without error details when the database fails", async () => {
	db.close();

	const response = await app.request("/api/v1/health");

	equal(response.status, 503);
	deepEqual(await response.json(), { ok: false });
});
