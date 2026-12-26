import { describe, test, before, after } from "node:test";
import { deepEqual, ok, equal, throws } from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import Database, { type Database as DatabaseConnection } from "better-sqlite3";
import { runMigrations } from "./migrations/index.ts";
import migration001 from "./migrations/001_auth_setup.ts";
import migration002 from "./migrations/002_projects.ts";
import migration003 from "./migrations/003_mcp_auth.ts";
import migration004 from "./migrations/004_project_folders.ts";
import migration005 from "./migrations/005_nested_project_folders.ts";

describe("database initialization and migrations", () => {
	let tempDir: string;
	let db: DatabaseConnection;

	before(async () => {
		tempDir = await mkdtemp(join(tmpdir(), "marp-test-db-"));
		process.env.DATA_PATH = tempDir;
		// Dynamic import so DATA_PATH is set before db.ts initializes
		const module = await import("./db.ts");
		db = module.db;
	});

	after(async () => {
		db?.close();
		await rm(tempDir, { recursive: true, force: true });
		delete process.env.DATA_PATH;
	});

	test("user_version equals number of applied migrations", () => {
		const version = db.pragma("user_version", { simple: true });
		equal(version, 8);
	});

	test("creates all auth tables", () => {
		for (const table of [
			"user",
			"session",
			"account",
			"verification",
			"jwks",
			"oauthClient",
			"oauthResource",
			"oauthClientResource",
			"oauthRefreshToken",
			"oauthAccessToken",
			"oauthConsent",
			"oauthClientAssertion",
		]) {
			const row = db
				.prepare("select name from sqlite_master where type='table' and name=?")
				.get(table);
			ok(row, `table '${table}' should exist`);
		}
	});

	test("creates project tables", () => {
		for (const table of ["project", "project_collaborator", "project_folder"]) {
			const row = db
				.prepare("select name from sqlite_master where type='table' and name=?")
				.get(table);
			ok(row, `table '${table}' should exist`);
		}
	});

	test("creates expected indexes", () => {
		for (const idx of [
			"session_userId_idx",
			"account_userId_idx",
			"verification_identifier_idx",
			"project_ownerId_createdAt_idx",
			"project_collaborator_userId_createdAt_idx",
			"project_folder_ownerId_name_idx",
		]) {
			const row = db
				.prepare("select name from sqlite_master where type='index' and name=?")
				.get(idx);
			ok(row, `index '${idx}' should exist`);
		}
	});

	test("enables WAL journal mode", () => {
		equal(db.pragma("journal_mode", { simple: true }), "wal");
	});

	test("enables incremental auto-vacuum for new databases", () => {
		equal(db.pragma("auto_vacuum", { simple: true }), 2);
	});

	test("enables foreign key enforcement", () => {
		equal(db.pragma("foreign_keys", { simple: true }), 1);
	});

	test("runMigrations is idempotent", () => {
		runMigrations(db);
		equal(db.pragma("user_version", { simple: true }), 8);
	});
});

test("a failed migration rolls back schema changes and leaves the database retryable", () => {
	const db = new Database(":memory:");
	try {
		db.exec('create table "oauthClient" ("id" text)');
		throws(() => runMigrations(db), /oauthClient.*already exists/);
		equal(db.pragma("user_version", { simple: true }), 0);
		equal(db.prepare("select name from sqlite_master where name = 'jwks'").get(), undefined);

		db.exec('drop table "oauthClient"');
		runMigrations(db);
		equal(db.pragma("user_version", { simple: true }), 8);
		ok(db.prepare("select name from sqlite_master where name = 'jwks'").get());
	} finally {
		db.close();
	}
});

test("migrates existing projects to the top level", () => {
	const db = new Database(":memory:");
	try {
		migration001.up(db);
		migration002.up(db);
		migration003.up(db);
		db.pragma("user_version = 3");
		const now = new Date().toISOString();
		db.prepare(
			"insert into user (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, ?, ?, ?)",
		).run("legacy-user", "Legacy User", "legacy@example.com", 1, now, now);
		db.prepare(
			"insert into project (id, name, ownerId, createdAt, updatedAt) values (?, ?, ?, ?, ?)",
		).run("legacy-project", "Legacy Project", "legacy-user", now, now);

		runMigrations(db);

		const row = db
			.prepare("select id, name, folderId from project where id = ?")
			.get("legacy-project");
		deepEqual(row, { id: "legacy-project", name: "Legacy Project", folderId: null });
	} finally {
		db.close();
	}
});

test("preserves folder assignments when upgrading a version 4 database", () => {
	const db = new Database(":memory:");
	try {
		db.pragma("foreign_keys = ON");
		migration001.up(db);
		migration002.up(db);
		migration003.up(db);
		migration004.up(db);
		db.pragma("user_version = 4");
		const now = new Date().toISOString();
		db.prepare(
			"insert into user (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, ?, ?, ?)",
		).run("owner", "Owner", "owner@example.com", 1, now, now);
		db.exec("insert into project_folder (id, ownerId, name) values ('folder', 'owner', 'Archive')");
		db.prepare(
			"insert into project (id, name, ownerId, createdAt, updatedAt, folderId) values (?, ?, ?, ?, ?, ?)",
		).run("deck", "Deck", "owner", now, now, "folder");

		runMigrations(db);

		deepEqual(db.prepare("select id, name, parentId from project_folder").get(), {
			id: "folder",
			name: "Archive",
			parentId: null,
		});
		deepEqual(db.prepare("select folderId from project").get(), { folderId: "folder" });
		deepEqual(db.pragma("foreign_key_check"), []);
	} finally {
		db.close();
	}
});

test("appends offline_access to existing MCP OAuth clients when upgrading a version 5 database", () => {
	const db = new Database(":memory:");
	try {
		db.pragma("foreign_keys = ON");
		migration001.up(db);
		migration002.up(db);
		migration003.up(db);
		migration004.up(db);
		migration005.up(db);
		db.pragma("user_version = 5");
		const insert = db.prepare(
			'insert into "oauthClient" (id, clientId, scopes, redirectUris) values (?, ?, ?, ?)',
		);
		insert.run(
			"legacy",
			"legacy-client",
			JSON.stringify(["presentations:read", "presentations:write"]),
			JSON.stringify(["http://127.0.0.1/callback"]),
		);
		insert.run(
			"already-offline",
			"offline-client",
			JSON.stringify(["presentations:read", "offline_access"]),
			JSON.stringify(["http://127.0.0.1/callback"]),
		);
		insert.run("null-scopes", "null-client", null, JSON.stringify(["http://127.0.0.1/callback"]));
		insert.run(
			"unrelated",
			"unrelated-client",
			JSON.stringify(["openid"]),
			JSON.stringify(["http://127.0.0.1/callback"]),
		);

		runMigrations(db);

		const readScopes = (id: string) =>
			(
				db.prepare('select scopes from "oauthClient" where id = ?').get(id) as {
					scopes: string | null;
				}
			).scopes;
		deepEqual(JSON.parse(readScopes("legacy")!), [
			"presentations:read",
			"presentations:write",
			"offline_access",
		]);
		deepEqual(JSON.parse(readScopes("already-offline")!), ["presentations:read", "offline_access"]);
		equal(readScopes("null-scopes"), null);
		deepEqual(JSON.parse(readScopes("unrelated")!), ["openid"]);
	} finally {
		db.close();
	}
});

test("existing users become regular users when upgrading a version 7 database", () => {
	const db = new Database(":memory:");
	try {
		runMigrations(db);
		db.exec('alter table "user" drop column "role"');
		db.pragma("user_version = 7");
		const now = new Date().toISOString();
		db.prepare(
			"insert into user (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, ?, ?, ?)",
		).run("legacy-user", "Legacy User", "legacy@example.com", 1, now, now);

		runMigrations(db);

		deepEqual(db.prepare("select id, role from user").get(), { id: "legacy-user", role: "user" });
		throws(() => db.exec("update user set role = null"), /NOT NULL/);
	} finally {
		db.close();
	}
});
