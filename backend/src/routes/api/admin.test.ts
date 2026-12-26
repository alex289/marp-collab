import { after, afterEach, before, beforeEach, mock, test } from "node:test";
import { deepEqual, equal, ok, rejects } from "node:assert/strict";
import { createHmac } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Document } from "@hocuspocus/server";
import type { Database } from "better-sqlite3";
import { Hono } from "hono";
import { captureAuditEvents } from "../../helpers/capture-audit-events.ts";
import type { HonoVariables } from "../../types.ts";

const secret = "admin-routes-test-secret";
const documentText = "# Deck";

let tempDir: string;
let db: Database;
let app: Hono<{ Variables: HonoVariables }>;
let auth: typeof import("../../auth.ts").auth;
let users: typeof import("../../admin/users.ts");
let storage: typeof import("../../projects/storage.ts");
let quota: typeof import("../../projects/storage-quota.ts");
let operations: typeof import("../../projects/project-operations.ts");
let connections: typeof import("../../collab/connections.ts");
let collabServer: typeof import("../../collab/hocuspocus.ts").collabServer;
let requireAdmin: typeof import("../../middleware/require-admin-middleware.ts").requireAdmin;

before(async () => {
	tempDir = await mkdtemp(join(tmpdir(), "marp-test-admin-route-"));
	process.env.DATA_PATH = tempDir;
	process.env.AUTH_SECRET = secret;
	process.env.MAX_USER_STORAGE_MB = "10";
	({ db } = await import("../../db/db.ts"));
	({ auth } = await import("../../auth.ts"));
	users = await import("../../admin/users.ts");
	storage = await import("../../projects/storage.ts");
	quota = await import("../../projects/storage-quota.ts");
	operations = await import("../../projects/project-operations.ts");
	connections = await import("../../collab/connections.ts");
	({ collabServer } = await import("../../collab/hocuspocus.ts"));
	({ requireAdmin } = await import("../../middleware/require-admin-middleware.ts"));
	const { apiAuthMiddleware } = await import("../../middleware/api-auth-middleware.ts");

	app = new Hono<{ Variables: HonoVariables }>();
	app.on(["GET", "POST"], "/api/v1/auth/*", (c) => auth.handler(c.req.raw));
	app.use("/api/*", apiAuthMiddleware);
	app.route("/api/v1", (await import("../api.ts")).default);
});

beforeEach(() => {
	db.exec("delete from user");
	insertUser("admin", "admin");
	insertUser("owner");
	insertUser("member");
});

afterEach(() => {
	mock.restoreAll();
	for (const document of collabServer.documents.values()) {
		document.destroy();
	}
	collabServer.documents.clear();
});

after(async () => {
	db?.close();
	await rm(tempDir, { recursive: true, force: true });
	delete process.env.DATA_PATH;
	delete process.env.AUTH_SECRET;
	delete process.env.MAX_USER_STORAGE_MB;
});

function insertUser(id: string, role = "user") {
	const now = new Date().toISOString();
	db.prepare(
		"insert into user (id, name, email, emailVerified, createdAt, updatedAt, role) values (?, ?, ?, ?, ?, ?, ?)",
	).run(id, `Name ${id}`, `${id}@example.com`, 1, now, now, role);
}

async function insertProject(id: string, ownerId = "owner", folderId: string | null = null) {
	const now = new Date().toISOString();
	db.prepare(
		"insert into project (id, name, createdAt, updatedAt, ownerId, folderId) values (?, ?, ?, ?, ?, ?)",
	).run(id, `Project ${id}`, now, now, ownerId, folderId);
	await storage.saveDocumentContent(`project/${id}/deck.md`, documentText);
	quota.invalidateProjectStorageUsage(id);
}

function insertCollaborator(projectId: string, userId: string, readOnly: boolean) {
	db.prepare(
		"insert into project_collaborator (projectId, userId, readOnly, createdAt) values (?, ?, ?, ?)",
	).run(projectId, userId, readOnly ? 1 : 0, new Date().toISOString());
}

function count(table: string) {
	return (db.prepare(`select count(*) as total from "${table}"`).get() as { total: number }).total;
}

function roleOf(userId: string) {
	const row = db.prepare("select role from user where id = ?").get(userId);
	return (row as { role: string } | undefined)?.role;
}

function collaboratorsOf(projectId: string) {
	return db
		.prepare(
			"select userId, readOnly from project_collaborator where projectId = ? order by userId",
		)
		.all(projectId);
}

function projectDirectoryExists(projectId: string) {
	return existsSync(join(tempDir, "presentations", projectId));
}

async function sessionCookie(userId: string) {
	const context = await auth.$context;
	const { token } = await context.internalAdapter.createSession(userId);
	const signature = createHmac("sha256", secret).update(token).digest("base64");
	return `${context.authCookies.sessionToken.name}=${encodeURIComponent(`${token}.${signature}`)}`;
}

async function request(path: string, method = "GET", body?: unknown, userId = "admin") {
	return app.request(`/api/v1/admin${path}`, {
		method,
		headers: { cookie: await sessionCookie(userId), "content-type": "application/json" },
		body: body === undefined ? undefined : JSON.stringify(body),
	});
}

function openConnection(projectId: string, userId: string) {
	const connection = { closeCalls: 0, close: () => void (connection.closeCalls += 1) };
	const unregister = connections.registerProjectConnection({
		socketId: `${projectId}-${userId}`,
		documentName: `project/${projectId}/deck.md`,
		userId,
		sessionId: `${userId}-session`,
		connection,
	});
	return { connection, unregister };
}

test("requires a signed-in administrator and disables caching", async () => {
	const anonymous = await app.request("/api/v1/admin/users");
	equal(anonymous.status, 401);
	for (const [path, method] of [
		["/users", "GET"],
		["/users/owner", "DELETE"],
		["/projects", "GET"],
	]) {
		const response = await request(path, method, undefined, "member");
		equal(response.status, 403);
		equal(response.headers.get("cache-control"), "no-store");
	}
	const allowed = await request("/users");
	equal(allowed.status, 200);
	equal(allowed.headers.get("cache-control"), "no-store");
});

test("rejects requests authenticated only by an asset token", async () => {
	const tokenApp = new Hono<{ Variables: HonoVariables }>();
	tokenApp.use(async (c, next) => {
		c.set("assetTokenProjectId", "deck");
		c.set("assetTokenUserId", "admin");
		await next();
	});
	tokenApp.get("/", requireAdmin, (c) => c.text("reached"));
	equal((await tokenApp.request("/")).status, 401);
});

test("a demoted administrator loses access while the session cookie cache still says admin", async () => {
	const cookie = await sessionCookie("admin");
	const first = await app.request("/api/v1/admin/users", { headers: { cookie } });
	equal(first.status, 200);
	const cached = [cookie, ...first.headers.getSetCookie().map((entry) => entry.split(";")[0])].join(
		"; ",
	);

	db.prepare("update user set role = 'user' where id = 'admin'").run();

	const session = await app.request("/api/v1/auth/get-session", { headers: { cookie: cached } });
	equal(((await session.json()) as { user: { role: string } }).user.role, "admin");
	const second = await app.request("/api/v1/admin/users", { headers: { cookie: cached } });
	equal(second.status, 403);
});

test("users cannot change their own role through the auth endpoints", async () => {
	const response = await app.request("/api/v1/auth/update-user", {
		method: "POST",
		headers: {
			cookie: await sessionCookie("member"),
			"content-type": "application/json",
			origin: "http://localhost:5173",
		},
		body: JSON.stringify({ role: "admin" }),
	});
	equal(response.status, 400);
	equal(((await response.json()) as { code: string }).code, "FIELD_NOT_ALLOWED");
	equal(roleOf("member"), "user");
});

test("lists every user with their role, projects and storage", async () => {
	await insertProject("list-a");
	await insertProject("list-b");
	await insertProject("list-c", "member");
	insertCollaborator("list-a", "member", false);

	const { users: listed } = (await (await request("/users")).json()) as {
		users: { id: string; createdAt: string }[];
	};
	const byId = new Map(
		listed.map(({ createdAt, ...user }) => {
			ok(!Number.isNaN(Date.parse(createdAt)));
			return [user.id, user];
		}),
	);
	const storageLimitBytes = 10 * 1024 * 1024;
	deepEqual(byId.get("owner"), {
		id: "owner",
		name: "Name owner",
		email: "owner@example.com",
		role: "user",
		projectCount: 2,
		storageUsedBytes: 2 * documentText.length,
		storageLimitBytes,
	});
	deepEqual(byId.get("admin"), {
		id: "admin",
		name: "Name admin",
		email: "admin@example.com",
		role: "admin",
		projectCount: 0,
		storageUsedBytes: 0,
		storageLimitBytes,
	});
	equal(listed.length, 3);
});

test("changes roles and validates the request", async () => {
	equal((await request("/users/member/role", "PATCH", { role: "admin" })).status, 200);
	equal(roleOf("member"), "admin");
	equal((await request("/users/member/role", "PATCH", { role: "user" })).status, 200);
	equal(roleOf("member"), "user");

	equal((await request("/users/member/role", "PATCH", { role: "owner" })).status, 400);
	equal((await request("/users/member/role", "PATCH")).status, 400);
	equal((await request("/users/nobody/role", "PATCH", { role: "admin" })).status, 404);
	equal(roleOf("member"), "user");
});

test("audits successful changes only", async (t) => {
	await insertProject("audited");
	const events = captureAuditEvents(t);

	equal((await request("/users/nobody/role", "PATCH", { role: "admin" })).status, 404);
	equal((await request("/users/admin", "DELETE")).status, 400);
	equal((await request("/users/member/role", "PATCH", { role: "admin" })).status, 200);
	const transfer = { newOwnerId: "member" };
	equal((await request("/projects/audited/transfer", "POST", transfer)).status, 200);
	equal((await request("/users/owner", "DELETE")).status, 200);

	const common = { audit: true, outcome: "success", actorUserId: "admin" };
	deepEqual(
		events.filter(({ event }) => String(event).startsWith("admin.")),
		[
			{
				...common,
				level: "info",
				event: "admin.user.role_changed",
				targetType: "user",
				targetId: "member",
				detail: { role: "admin" },
			},
			{
				...common,
				level: "info",
				event: "admin.project.transferred",
				targetType: "project",
				targetId: "audited",
				detail: { newOwnerId: "member", previousOwnerKept: false },
			},
			{
				...common,
				level: "warn",
				event: "admin.user.deleted",
				targetType: "user",
				targetId: "owner",
			},
		],
	);
});

test("administrators cannot demote or delete themselves", async () => {
	insertUser("second-admin", "admin");
	equal((await request("/users/admin/role", "PATCH", { role: "user" })).status, 400);
	equal((await request("/users/admin", "DELETE")).status, 400);
	equal(roleOf("admin"), "admin");
});

test("the last administrator cannot be demoted or deleted", async () => {
	// An actor can lose the role after passing requireAdmin, which leaves only the target.
	deepEqual(users.changeUserRole("member", "admin", "user"), { ok: false, reason: "last-admin" });
	deepEqual(await users.deleteUserWithProjects("member", "admin"), {
		ok: false,
		reason: "last-admin",
	});
	equal(roleOf("admin"), "admin");
});

test("two administrators deleting each other leave one", async () => {
	insertUser("second-admin", "admin");
	await insertProject("mutual", "second-admin");
	const deletion = users.deleteUserWithProjects("admin", "second-admin");
	deepEqual(users.changeUserRole("second-admin", "admin", "user"), {
		ok: false,
		reason: "last-admin",
	});
	deepEqual(await users.deleteUserWithProjects("second-admin", "admin"), {
		ok: false,
		reason: "last-admin",
	});
	deepEqual(await deletion, { ok: true });
	deepEqual([roleOf("admin"), roleOf("second-admin")], ["admin", undefined]);
});

test("deleting a user removes their files, rows and collaboration connections", async () => {
	db.exec("insert into project_folder (id, ownerId, name) values ('parent', 'owner', 'Parent')");
	db.exec(
		"insert into project_folder (id, ownerId, name, parentId) values ('child', 'owner', 'Child', 'parent')",
	);
	await insertProject("delete-a", "owner", "child");
	await insertProject("delete-b");
	await insertProject("keep", "member");
	insertCollaborator("delete-a", "member", false);
	insertCollaborator("keep", "owner", false);
	await sessionCookie("owner");
	const ownerInShared = openConnection("keep", "owner");
	const memberInShared = openConnection("keep", "member");
	for (const projectId of ["delete-a", "delete-b", "keep"]) {
		const name = `project/${projectId}/deck.md`;
		collabServer.documents.set(name, new Document(name));
	}
	const closed = mock.method(collabServer, "closeConnections", () => undefined);

	const response = await request("/users/owner", "DELETE");

	equal(response.status, 200);
	equal(roleOf("owner"), undefined);
	deepEqual(
		["delete-a", "delete-b", "keep"].map((id) => projectDirectoryExists(id)),
		[false, false, true],
	);
	deepEqual(db.prepare("select id from project").all(), [{ id: "keep" }]);
	equal(count("project_folder"), 0);
	equal(count("project_collaborator"), 0);
	equal((db.prepare("select 1 from session where userId = 'owner'").all() as unknown[]).length, 0);
	equal(ownerInShared.connection.closeCalls, 1);
	equal(memberInShared.connection.closeCalls, 0);
	deepEqual(
		new Set(closed.mock.calls.map((call) => (call.arguments as unknown[])[0])),
		new Set(["project/delete-a/deck.md", "project/delete-b/deck.md"]),
	);
	memberInShared.unregister();
	equal((await request("/users/owner", "DELETE")).status, 404);
});

test("deleting a user also removes projects and files added while it runs", async () => {
	await insertProject("racing");
	const upload = Promise.withResolvers<void>();
	const uploading = operations.withProjectContentMutation("racing", async () => {
		await upload.promise;
		await storage.saveDocumentContent("project/racing/late.md", "late");
	});
	const deletion = users.deleteUserWithProjects("admin", "owner");
	await insertProject("racing-new");
	deepEqual(await users.deleteUserWithProjects("admin", "owner"), {
		ok: false,
		reason: "deleting",
	});
	upload.resolve();
	await uploading;

	deepEqual(await deletion, { ok: true });
	equal(count("project"), 0);
	equal(projectDirectoryExists("racing"), false);
	equal(projectDirectoryExists("racing-new"), false);
});

test("refuses to delete a user while one of their projects syncs and releases the other locks", async () => {
	await insertProject("sync-a");
	await insertProject("sync-b");
	const sync = operations.beginProjectSync("sync-b")!;
	try {
		equal((await request("/users/owner", "DELETE")).status, 409);
	} finally {
		sync.release();
	}
	equal(roleOf("owner"), "user");
	ok(projectDirectoryExists("sync-a") && projectDirectoryExists("sync-b"));
	for (const projectId of ["sync-a", "sync-b"]) {
		const release = operations.beginProjectRepositoryOperation(projectId);
		ok(release);
		release();
	}
	equal((await request("/users/owner", "DELETE")).status, 200);
});

test("a failed file deletion keeps the user so the deletion can be retried", async () => {
	await insertProject("stuck");
	const now = new Date().toISOString();
	// Storage refuses this id, so deleting its directory throws.
	db.prepare(
		"insert into project (id, name, createdAt, updatedAt, ownerId) values (?, ?, ?, ?, ?)",
	).run("invalid_id", "Invalid", now, now, "owner");

	await rejects(users.deleteUserWithProjects("admin", "owner"));
	equal(roleOf("owner"), "user");

	db.exec("delete from project where id = 'invalid_id'");
	deepEqual(await users.deleteUserWithProjects("admin", "owner"), { ok: true });
	equal(projectDirectoryExists("stuck"), false);
});

test("lists every project with its owner, storage and collaborators", async () => {
	await insertProject("overview");
	insertCollaborator("overview", "member", true);
	insertCollaborator("overview", "admin", false);

	const { projects } = (await (await request("/projects")).json()) as {
		projects: Record<string, unknown>[];
	};
	equal(projects.length, 1);
	const { createdAt, updatedAt, ...project } = projects[0];
	ok(!Number.isNaN(Date.parse(createdAt as string)));
	ok(!Number.isNaN(Date.parse(updatedAt as string)));
	deepEqual(project, {
		id: "overview",
		name: "Project overview",
		ownerId: "owner",
		ownerName: "Name owner",
		ownerEmail: "owner@example.com",
		storageBytes: documentText.length,
		collaboratorCount: 2,
	});
});

test("transferring a project resets its folder and removes the previous owner", async () => {
	db.exec("insert into project_folder (id, ownerId, name) values ('folder', 'owner', 'Folder')");
	await insertProject("transfer", "owner", "folder");
	insertCollaborator("transfer", "member", true);
	insertCollaborator("transfer", "owner", false);
	const previousOwner = openConnection("transfer", "owner");
	const newOwner = openConnection("transfer", "member");
	equal(await quota.getUserStorageUsage("owner"), documentText.length);
	await storage.saveDocumentContent("project/transfer/deck.md", `${documentText} longer`);

	const response = await request("/projects/transfer/transfer", "POST", { newOwnerId: "member" });

	equal(response.status, 200);
	deepEqual(db.prepare("select ownerId, folderId from project").get(), {
		ownerId: "member",
		folderId: null,
	});
	deepEqual(collaboratorsOf("transfer"), []);
	equal(previousOwner.connection.closeCalls, 1);
	equal(newOwner.connection.closeCalls, 1);
	equal(await quota.getUserStorageUsage("owner"), 0);
	equal(await quota.getUserStorageUsage("member"), `${documentText} longer`.length);
});

test("transferring a project can keep the previous owner as an editor", async () => {
	await insertProject("transfer-keep");
	insertCollaborator("transfer-keep", "member", false);
	const previousOwner = openConnection("transfer-keep", "owner");

	const response = await request("/projects/transfer-keep/transfer", "POST", {
		newOwnerId: "member",
		keepPreviousOwnerAsCollaborator: true,
	});

	equal(response.status, 200);
	deepEqual(collaboratorsOf("transfer-keep"), [{ userId: "owner", readOnly: 0 }]);
	equal(previousOwner.connection.closeCalls, 0);
	previousOwner.unregister();
});

test("refuses invalid transfers", async () => {
	await insertProject("transfer-invalid");
	const transfer = (body: unknown, projectId = "transfer-invalid") =>
		request(`/projects/${projectId}/transfer`, "POST", body);

	equal((await transfer({})).status, 400);
	equal((await transfer({ newOwnerId: "owner" })).status, 400);
	equal((await transfer({ newOwnerId: "nobody" })).status, 404);
	equal((await transfer({ newOwnerId: "member" }, "missing")).status, 404);
	const sync = operations.beginProjectSync("transfer-invalid")!;
	try {
		equal((await transfer({ newOwnerId: "member" })).status, 409);
	} finally {
		sync.release();
	}
	deepEqual(db.prepare("select ownerId from project").get(), { ownerId: "owner" });
});

test("refuses to transfer a project to a user who is being deleted", async () => {
	await insertProject("transfer-race");
	await insertProject("member-deck", "member");
	const deletion = users.deleteUserWithProjects("admin", "member");
	const response = await request("/projects/transfer-race/transfer", "POST", {
		newOwnerId: "member",
	});
	equal(response.status, 404);
	deepEqual(await deletion, { ok: true });
	ok(projectDirectoryExists("transfer-race"));
});
