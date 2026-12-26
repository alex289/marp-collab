import { afterEach, beforeEach, describe, test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import Database, { type Database as DatabaseConnection } from "better-sqlite3";
import { logger } from "../helpers/logger.ts";
import {
	findOrphanedProjectDirectories,
	pruneExpiredAuthRecords,
	reclaimDatabaseSpace,
	runMaintenance,
	startMaintenanceSchedule,
} from "./maintenance.ts";
import { runMigrations } from "./migrations/index.ts";

const HOUR = 60 * 60 * 1000;
const now = Date.now();
const iso = (offsetMs: number) => new Date(now + offsetMs).toISOString();
const PAST = iso(-HOUR);
const FUTURE = iso(HOUR);

let tempDir: string;
let presentationsDir: string;
let db: DatabaseConnection;

beforeEach(async () => {
	tempDir = await mkdtemp(join(tmpdir(), "marp-test-maintenance-"));
	presentationsDir = join(tempDir, "presentations");
	db = new Database(join(tempDir, "db.sqlite"));
	db.pragma("auto_vacuum = incremental");
	db.pragma("journal_mode = WAL");
	db.pragma("foreign_keys = ON");
	runMigrations(db);
	insert("user", {
		id: "user",
		name: "User",
		email: "user@example.com",
		emailVerified: 1,
		createdAt: PAST,
		updatedAt: PAST,
	});
	insert("oauthClient", { id: "client", clientId: "client", redirectUris: "[]" });
});

afterEach(async () => {
	db.close();
	await rm(tempDir, { recursive: true, force: true });
});

function insert(table: string, row: Record<string, string | number | null>) {
	const columns = Object.keys(row);
	db.prepare(
		`insert into "${table}" (${columns.map((column) => `"${column}"`).join(", ")})
		values (${columns.map((column) => `@${column}`).join(", ")})`,
	).run(row);
}

function insertSession(id: string, expiresAt: string | number) {
	insert("session", {
		id,
		expiresAt,
		token: id,
		createdAt: PAST,
		updatedAt: PAST,
		userId: "user",
	});
}

function insertVerification(id: string, expiresAt: string | number) {
	insert("verification", {
		id,
		identifier: id,
		value: "{}",
		expiresAt,
		createdAt: PAST,
		updatedAt: PAST,
	});
}

function insertToken(
	table: "oauthAccessToken" | "oauthRefreshToken",
	id: string,
	expiresAt: string | number,
	extra: Record<string, string | null> = {},
) {
	insert(table, {
		id,
		token: id,
		clientId: "client",
		userId: "user",
		expiresAt,
		createdAt: PAST,
		scopes: "[]",
		...extra,
	});
}

function insertProject(id: string) {
	insert("project", { id, name: id, createdAt: PAST, updatedAt: PAST, ownerId: "user" });
}

const ids = (table: string) => db.prepare(`select id from "${table}" order by id`).pluck().all();

describe("pruneExpiredAuthRecords", () => {
	test("deletes only expired rows from every table", () => {
		for (const [id, expiresAt] of [
			["active", FUTURE],
			["expired", PAST],
		] as const) {
			insertSession(id, expiresAt);
			insertVerification(id, expiresAt);
			insertToken("oauthRefreshToken", id, expiresAt);
			insertToken("oauthAccessToken", id, expiresAt, { refreshId: id, sessionId: id });
			insert("oauthClientAssertion", { id, expiresAt });
		}

		deepEqual(pruneExpiredAuthRecords(db, now), {
			session: 1,
			verification: 1,
			oauthAccessToken: 1,
			oauthRefreshToken: 1,
			oauthClientAssertion: 1,
		});
		for (const table of [
			"session",
			"verification",
			"oauthAccessToken",
			"oauthRefreshToken",
			"oauthClientAssertion",
		]) {
			deepEqual(ids(table), ["active"], table);
		}
	});

	test("compares ISO text and millisecond timestamps, and keeps unreadable values", () => {
		insertVerification("iso-boundary", iso(0));
		insertVerification("iso-expired", iso(-1));
		insertVerification("iso-offset-active", iso(3 * HOUR).replace("Z", "+02:00"));
		insertVerification("iso-offset-expired", iso(HOUR).replace("Z", "+02:00"));
		insertVerification("ms-active", now + 1);
		insertVerification("ms-expired", now - 1);
		insertVerification("unreadable", "not a date");

		equal(pruneExpiredAuthRecords(db, now).verification, 3);
		deepEqual(ids("verification"), [
			"iso-boundary",
			"iso-offset-active",
			"ms-active",
			"unreadable",
		]);
	});

	test("keeps revoked refresh tokens until they expire and their replay window closes", () => {
		insertToken("oauthRefreshToken", "revoked-expired", PAST, { revoked: PAST });
		insertToken("oauthRefreshToken", "revoked-unexpired", FUTURE, { revoked: PAST });
		insertToken("oauthRefreshToken", "replay-closed", PAST, {
			revoked: PAST,
			rotationReplayExpiresAt: PAST,
		});
		insertToken("oauthRefreshToken", "replay-open", PAST, {
			revoked: PAST,
			rotationReplayExpiresAt: FUTURE,
		});

		equal(pruneExpiredAuthRecords(db, now).oauthRefreshToken, 2);
		deepEqual(ids("oauthRefreshToken"), ["replay-open", "revoked-unexpired"]);
	});

	test("keeps an expired refresh token while its access token is active", () => {
		insertToken("oauthRefreshToken", "refresh", PAST);
		insertToken("oauthAccessToken", "access", FUTURE, { refreshId: "refresh" });

		pruneExpiredAuthRecords(db, now);
		deepEqual(ids("oauthAccessToken"), ["access"]);
		deepEqual(ids("oauthRefreshToken"), ["refresh"]);

		pruneExpiredAuthRecords(db, now + 2 * HOUR);
		deepEqual(ids("oauthRefreshToken"), []);
	});

	test("keeps an expired session while an unexpired access token is bound to it", () => {
		insertSession("session", PAST);
		insertToken("oauthAccessToken", "access", FUTURE, { sessionId: "session" });

		pruneExpiredAuthRecords(db, now);
		equal(db.prepare('select sessionId from "oauthAccessToken"').pluck().get(), "session");

		pruneExpiredAuthRecords(db, now + 2 * HOUR);
		deepEqual(ids("session"), []);
	});

	test("does not let an offline refresh token hold on to its expired session", () => {
		insertSession("session", PAST);
		insertToken("oauthRefreshToken", "refresh", FUTURE, {
			sessionId: "session",
			scopes: '["offline_access"]',
		});

		pruneExpiredAuthRecords(db, now);
		deepEqual(ids("session"), []);
		deepEqual(ids("oauthRefreshToken"), ["refresh"]);
	});
});

test("reclaimDatabaseSpace returns free pages to the file system", () => {
	const freePages = () => db.pragma("freelist_count", { simple: true }) as number;
	db.exec("create table filler (data blob)");
	const add = db.prepare("insert into filler values (zeroblob(4000))");
	db.transaction(() => {
		for (let i = 0; i < 200; i += 1) {
			add.run();
		}
	})();
	db.exec("delete from filler");
	ok(freePages() > 0);

	reclaimDatabaseSpace(db);

	equal(freePages(), 0);
	equal(db.pragma("integrity_check", { simple: true }), "ok");
});

describe("findOrphanedProjectDirectories", () => {
	test("reports directories without a project and leaves everything in place", async () => {
		insertProject("known");
		for (const name of ["known", "orphan-b", "orphan-a"]) {
			await mkdir(join(presentationsDir, name), { recursive: true });
			await writeFile(join(presentationsDir, name, "deck.md"), "# Deck");
		}
		await writeFile(join(presentationsDir, "stray-file"), "");
		const before = await readdir(presentationsDir, { recursive: true });

		deepEqual(await findOrphanedProjectDirectories(db, presentationsDir), ["orphan-a", "orphan-b"]);
		deepEqual(await readdir(presentationsDir, { recursive: true }), before);
	});

	test("ignores staging directories of imports that may still be running", async () => {
		const old = new Date(Date.now() - 2 * HOUR);
		await mkdir(join(presentationsDir, "staging-new"), { recursive: true });
		await mkdir(join(presentationsDir, "staging-old"));
		await utimes(join(presentationsDir, "staging-old"), old, old);

		deepEqual(await findOrphanedProjectDirectories(db, presentationsDir), ["staging-old"]);
	});

	test("returns nothing when the presentations directory does not exist", async () => {
		deepEqual(await findOrphanedProjectDirectories(db, presentationsDir), []);
	});
});

test("runMaintenance logs a summary and warns about orphaned directories", async (t) => {
	const info = t.mock.method(logger, "info", () => undefined);
	const warn = t.mock.method(logger, "warn", () => undefined);
	insertSession("expired", PAST);
	await mkdir(join(presentationsDir, "orphan"), { recursive: true });

	await runMaintenance({ db, presentationsDir });

	equal(info.mock.callCount(), 1);
	equal(warn.mock.callCount(), 1);
	deepEqual(warn.mock.calls[0]?.arguments[0], { count: 1, directories: ["orphan"] });
	deepEqual(await readdir(presentationsDir), ["orphan"]);
});

test("runMaintenance logs failures instead of throwing", async (t) => {
	const error = t.mock.method(logger, "error", () => undefined);
	const closedDb = new Database(":memory:");
	closedDb.close();
	await mkdir(presentationsDir);

	await runMaintenance({ db: closedDb, presentationsDir });

	equal(error.mock.callCount(), 3);
});

test("startMaintenanceSchedule runs immediately, repeats, and stops", (t) => {
	t.mock.method(logger, "info", () => undefined);
	t.mock.timers.enable({ apis: ["setInterval"] });

	insertSession("startup", PAST);
	const stop = startMaintenanceSchedule({ db, presentationsDir }, 1000);
	deepEqual(ids("session"), []);

	insertSession("interval", PAST);
	t.mock.timers.tick(1000);
	deepEqual(ids("session"), []);

	stop();
	insertSession("stopped", PAST);
	t.mock.timers.tick(5000);
	deepEqual(ids("session"), ["stopped"]);
});
