import { after, before, beforeEach, test } from "node:test";
import { deepEqual, equal } from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { Database } from "better-sqlite3";

let tempDir: string;
let db: Database;
let adminEmails: typeof import("./admin-emails.ts");

before(async () => {
	tempDir = await mkdtemp(join(tmpdir(), "marp-test-admin-emails-"));
	process.env.DATA_PATH = tempDir;
	({ db } = await import("../db/db.ts"));
	adminEmails = await import("./admin-emails.ts");
});

beforeEach(() => {
	db.exec("delete from user");
});

after(async () => {
	db?.close();
	await rm(tempDir, { recursive: true, force: true });
	delete process.env.DATA_PATH;
});

function insertUser(id: string, email: string, role = "user") {
	const now = new Date().toISOString();
	db.prepare(
		"insert into user (id, name, email, emailVerified, createdAt, updatedAt, role) values (?, ?, ?, ?, ?, ?, ?)",
	).run(id, id, email, 1, now, now, role);
}

function roles() {
	const rows = db.prepare("select id, role from user").all() as { id: string; role: string }[];
	return Object.fromEntries(rows.map(({ id, role }) => [id, role]));
}

test("parses a comma-separated list, ignoring case, spaces and empty entries", () => {
	deepEqual(
		[...adminEmails.parseAdminEmails({ ADMIN_EMAILS: " Boss@Example.com, ,ops@example.com,," })],
		["boss@example.com", "ops@example.com"],
	);
	equal(adminEmails.parseAdminEmails({}).size, 0);
	equal(adminEmails.parseAdminEmails({ ADMIN_EMAILS: "" }).size, 0);
});

test("startup promotes listed users and never demotes other admins", () => {
	insertUser("listed", "Boss@example.com");
	insertUser("similar", "notboss@example.com");
	insertUser("appointed", "appointed@example.com", "admin");

	const env = { ADMIN_EMAILS: "boss@EXAMPLE.com" };
	equal(adminEmails.promoteConfiguredAdmins(env), 1);
	deepEqual(roles(), { listed: "admin", similar: "user", appointed: "admin" });
	equal(adminEmails.promoteConfiguredAdmins(env), 0);
	equal(adminEmails.promoteConfiguredAdmins({}), 0);
	deepEqual(roles(), { listed: "admin", similar: "user", appointed: "admin" });
});
