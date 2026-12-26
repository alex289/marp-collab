import { after, before, beforeEach, test } from "node:test";
import { deepEqual, equal } from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { Database } from "better-sqlite3";

let tempDir: string;
let db: Database;
let adminEmails: typeof import("./admin-emails.ts");
let auth: typeof import("../auth.ts").auth;

before(async () => {
	tempDir = await mkdtemp(join(tmpdir(), "marp-test-admin-emails-"));
	process.env.DATA_PATH = tempDir;
	process.env.AUTH_SECRET = "admin-emails-test-secret";
	({ db } = await import("../db/db.ts"));
	adminEmails = await import("./admin-emails.ts");
	({ auth } = await import("../auth.ts"));
});

beforeEach(() => {
	db.exec("delete from user");
	delete process.env.ADMIN_EMAILS;
});

after(async () => {
	db?.close();
	await rm(tempDir, { recursive: true, force: true });
	delete process.env.DATA_PATH;
	delete process.env.AUTH_SECRET;
	delete process.env.ADMIN_EMAILS;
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

test("a new user's role depends only on ADMIN_EMAILS", async () => {
	process.env.ADMIN_EMAILS = "boss@example.com";
	const { internalAdapter } = await auth.$context;
	const source = { method: "oauth", oauth: { providerId: "0" } } as const;
	const boss = await internalAdapter.createUser(
		{
			name: "Boss",
			email: "Boss@Example.com",
			emailVerified: true,
		},
		source,
	);
	const claimsAdmin = await internalAdapter.createUser(
		{
			name: "Other",
			email: "other@example.com",
			emailVerified: true,
			role: "admin",
		},
		source,
	);
	deepEqual(roles(), { [boss!.id]: "admin", [claimsAdmin!.id]: "user" });
});
