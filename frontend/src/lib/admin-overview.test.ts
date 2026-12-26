import { deepEqual, equal } from "node:assert/strict";
import { test } from "node:test";
import { filterProjects, filterUsers, summarizeUsers } from "./admin-overview.ts";
import type { AdminProject, AdminUser } from "./admin.ts";

function user(id: string, role: AdminUser["role"], storageUsedBytes: number): AdminUser {
	return {
		id,
		name: `Name ${id}`,
		email: `${id}@example.com`,
		role,
		createdAt: "2026-01-01T00:00:00.000Z",
		projectCount: 0,
		storageUsedBytes,
		storageLimitBytes: 100,
	};
}

function project(id: string, ownerName: string, collaboratorCount: number): AdminProject {
	return {
		id,
		name: `Deck ${id}`,
		ownerId: ownerName,
		ownerName,
		ownerEmail: `${ownerName}@example.com`,
		createdAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-01T00:00:00.000Z",
		storageBytes: 0,
		collaboratorCount,
	};
}

const users = [user("ada", "admin", 10), user("bob", "user", 80), user("cleo", "user", 0)];
const projects = [project("one", "ada", 0), project("two", "bob", 2)];
const ids = (items: { id: string }[]) => items.map(({ id }) => id);

test("filters users by role and by name or email", () => {
	deepEqual(ids(filterUsers(users, "", "all")), ["ada", "bob", "cleo"]);
	deepEqual(ids(filterUsers(users, "", "admins")), ["ada"]);
	deepEqual(ids(filterUsers(users, "", "users")), ["bob", "cleo"]);
	deepEqual(ids(filterUsers(users, " BOB@example ", "all")), ["bob"]);
	deepEqual(filterUsers(users, "bob", "admins"), []);
});

test("filters presentations by sharing and by name or owner", () => {
	deepEqual(ids(filterProjects(projects, "", "shared")), ["two"]);
	deepEqual(ids(filterProjects(projects, "deck one", "all")), ["one"]);
	deepEqual(ids(filterProjects(projects, "bob@", "all")), ["two"]);
});

test("summarizes users and their storage", () => {
	deepEqual(summarizeUsers(users), {
		total: 3,
		admins: 1,
		storageUsedBytes: 90,
		storageLimitBytes: 100,
		nearLimit: 1,
		largest: users[1],
	});
	equal(summarizeUsers([user("empty", "user", 0)]).largest, undefined);
});
