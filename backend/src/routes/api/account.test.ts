import { after, before, beforeEach, describe, test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import type { HonoVariables } from "../../types.ts";

const secret = "account-tests-secret-with-at-least-32-characters";
const HOUR = 60 * 60 * 1000;

describe("account routes", () => {
	let tempDir: string;
	let db: typeof import("../../db/db.ts").db;
	let auth: typeof import("../../auth.ts").auth;
	let app: Hono<{ Variables: HonoVariables }>;
	let registerProjectConnection: typeof import("../../collab/connections.ts").registerProjectConnection;
	let signAssetToken: typeof import("../../helpers/asset-token.ts").signAssetToken;
	let writeProjectFile: (projectId: string, content: string) => Promise<void>;

	before(async () => {
		tempDir = await mkdtemp(join(tmpdir(), "marp-account-"));
		process.env.DATA_PATH = tempDir;
		process.env.AUTH_SECRET = secret;
		process.env.MAX_USER_STORAGE_MB = "10";
		({ db } = await import("../../db/db.ts"));
		({ auth } = await import("../../auth.ts"));
		({ registerProjectConnection } = await import("../../collab/connections.ts"));
		({ signAssetToken } = await import("../../helpers/asset-token.ts"));
		const { mkdir, writeFile } = await import("node:fs/promises");
		writeProjectFile = async (projectId, content) => {
			const directory = join(tempDir, "presentations", projectId);
			await mkdir(directory, { recursive: true });
			await writeFile(join(directory, "presentation.md"), content);
		};
		const { apiAuthMiddleware } = await import("../../middleware/api-auth-middleware.ts");
		const { default: apiRouter } = await import("../api.ts");
		app = new Hono<{ Variables: HonoVariables }>();
		app.use("/api/*", apiAuthMiddleware);
		app.route("/api/v1", apiRouter);
	});

	after(async () => {
		db.close();
		await rm(tempDir, { recursive: true, force: true });
		delete process.env.DATA_PATH;
		delete process.env.AUTH_SECRET;
		delete process.env.MAX_USER_STORAGE_MB;
	});

	beforeEach(() => {
		db.exec('delete from user; delete from "oauthClient"; delete from verification;');
		const now = new Date().toISOString();
		for (const id of ["alice", "bob"]) {
			db.prepare(
				"insert into user (id,name,email,emailVerified,createdAt,updatedAt) values (?,?,?,1,?,?)",
			).run(id, id, `${id}@example.com`, now, now);
		}
	});

	async function signIn(userId: string) {
		const context = await auth.$context;
		const session = await context.internalAdapter.createSession(userId);
		const signature = createHmac("sha256", secret).update(session.token).digest("base64");
		const cookie = `${context.authCookies.sessionToken.name}=${encodeURIComponent(`${session.token}.${signature}`)}`;
		return { id: session.id, token: session.token, cookie };
	}

	function request(path: string, cookie?: string, method = "GET") {
		return app.request(`/api/v1/account${path}`, { method, headers: cookie ? { cookie } : {} });
	}

	async function listSessionIds(cookie: string): Promise<string[]> {
		const { sessions } = await (await request("/sessions", cookie)).json();
		return sessions.map((session: { id: string }) => session.id);
	}

	async function listClientIds(cookie: string): Promise<string[]> {
		const { clients } = await (await request("/mcp-clients", cookie)).json();
		return clients.map((client: { clientId: string }) => client.clientId);
	}

	function openCollabConnection(userId: string, sessionId: string) {
		let closed = false;
		registerProjectConnection({
			socketId: randomUUID(),
			documentName: "project/account-project/presentation.md",
			userId,
			sessionId,
			connection: {
				close: () => {
					closed = true;
				},
			},
		});
		return { isClosed: () => closed };
	}

	function addClient(clientId: string, name: string | null = clientId, uri: string | null = null) {
		db.prepare(
			'insert into "oauthClient" (id, clientId, name, uri, redirectUris) values (?, ?, ?, ?, ?)',
		).run(randomUUID(), clientId, name, uri, "[]");
	}

	function addConsent(userId: string, clientId: string, scopes: string[], createdAt = new Date()) {
		db.prepare(
			'insert into "oauthConsent" (id, clientId, userId, scopes, createdAt, updatedAt) values (?, ?, ?, ?, ?, ?)',
		).run(
			randomUUID(),
			clientId,
			userId,
			JSON.stringify(scopes),
			createdAt.toISOString(),
			createdAt.toISOString(),
		);
	}

	function addToken(
		table: "oauthRefreshToken" | "oauthAccessToken",
		userId: string,
		clientId: string,
		{
			scopes = ["presentations:read"],
			createdAt = new Date(),
			expiresAt = new Date(Date.now() + HOUR),
			revoked = false,
		}: { scopes?: string[]; createdAt?: Date; expiresAt?: Date; revoked?: boolean } = {},
	) {
		db.prepare(
			`insert into "${table}" (id, token, clientId, userId, scopes, createdAt, expiresAt, revoked) values (?, ?, ?, ?, ?, ?, ?, ?)`,
		).run(
			randomUUID(),
			randomUUID(),
			clientId,
			userId,
			JSON.stringify(scopes),
			createdAt.toISOString(),
			expiresAt.toISOString(),
			revoked ? createdAt.toISOString() : null,
		);
	}

	function countGrants(userId: string, clientId: string) {
		return ["oauthConsent", "oauthRefreshToken", "oauthAccessToken"].map(
			(table) =>
				(
					db
						.prepare(`select count(*) as count from "${table}" where userId = ? and clientId = ?`)
						.get(userId, clientId) as { count: number }
				).count,
		);
	}

	const endpoints: Array<[method: string, path: string]> = [
		["GET", "/storage"],
		["GET", "/sessions"],
		["DELETE", "/sessions"],
		["DELETE", "/sessions/some-session"],
		["GET", "/mcp-clients"],
		["DELETE", "/mcp-clients/some-client"],
	];

	test("rejects requests without a session, including ones with an asset token", async () => {
		const token = signAssetToken("project-1", "alice");
		for (const [method, path] of endpoints) {
			equal((await request(path, undefined, method)).status, 401, `${method} ${path}`);
			equal(
				(await request(`${path}?token=${token}`, undefined, method)).status,
				401,
				`${method} ${path} with an asset token`,
			);
		}
	});

	test("rejects an asset token identity even when the router is reached with one", async () => {
		const { default: accountRouter } = await import("./account.ts");
		const assetTokenApp = new Hono<{ Variables: HonoVariables }>();
		assetTokenApp.use((c, next) => {
			c.set("assetTokenUserId", "alice");
			c.set("assetTokenProjectId", "project-1");
			return next();
		});
		assetTokenApp.route("/account", accountRouter);
		for (const [method, path] of endpoints) {
			equal((await assetTokenApp.request(`/account${path}`, { method })).status, 401);
		}
	});

	test("marks every response as not cacheable", async () => {
		const { cookie } = await signIn("alice");
		for (const [method, path] of endpoints) {
			const response = await request(path, cookie, method);
			equal(response.headers.get("cache-control"), "no-store", `${method} ${path}`);
		}
	});

	test("rejects a revoked session that the cookie cache still accepts", async () => {
		const revoked = await signIn("alice");
		const other = await signIn("alice");
		const first = await request("/sessions", revoked.cookie);
		const cachedCookie = [
			revoked.cookie,
			...first.headers.getSetCookie().map((value) => value.split(";")[0]),
		].join("; ");
		ok(cachedCookie.includes("session_data"));

		equal((await request(`/sessions/${revoked.id}`, other.cookie, "DELETE")).status, 200);

		equal((await request("/sessions", cachedCookie, "DELETE")).status, 401);
		deepEqual(await listSessionIds(other.cookie), [other.id]);
	});

	test("reports storage used by the projects the user owns", async () => {
		const alice = await signIn("alice");
		const bob = await signIn("bob");
		const now = new Date().toISOString();
		db.prepare(
			"insert into project (id,name,ownerId,createdAt,updatedAt) values ('alice-deck','Deck','alice',?,?)",
		).run(now, now);
		await writeProjectFile("alice-deck", "# Hello");

		deepEqual(await (await request("/storage", alice.cookie)).json(), {
			usedBytes: 7,
			limitBytes: 10 * 1024 * 1024,
		});
		equal((await (await request("/storage", bob.cookie)).json()).usedBytes, 0);
	});

	test("lists only the user's unexpired sessions, newest first and without tokens", async () => {
		const older = await signIn("alice");
		const current = await signIn("alice");
		const expired = await signIn("alice");
		await signIn("bob");
		db.prepare("update session set createdAt = ?, ipAddress = ?, userAgent = ? where id = ?").run(
			new Date(Date.now() - HOUR).toISOString(),
			"203.0.113.7",
			"Firefox",
			older.id,
		);
		db.prepare("update session set expiresAt = ? where id = ?").run(
			new Date(Date.now() - HOUR).toISOString(),
			expired.id,
		);

		const response = await request("/sessions", current.cookie);
		equal(response.status, 200);
		const { sessions } = await response.json();
		deepEqual(
			sessions.map((session: { id: string; isCurrent: boolean }) => [
				session.id,
				session.isCurrent,
			]),
			[
				[current.id, true],
				[older.id, false],
			],
		);
		deepEqual(Object.keys(sessions[1]).sort(), [
			"createdAt",
			"expiresAt",
			"id",
			"ipAddress",
			"isCurrent",
			"updatedAt",
			"userAgent",
		]);
		equal(sessions[1].ipAddress, "203.0.113.7");
		equal(sessions[1].userAgent, "Firefox");
	});

	test("revokes a session and closes only its collab connections", async () => {
		const current = await signIn("alice");
		const other = await signIn("alice");
		const currentConnection = openCollabConnection("alice", current.id);
		const otherConnection = openCollabConnection("alice", other.id);

		equal((await request(`/sessions/${other.id}`, current.cookie, "DELETE")).status, 200);

		equal(otherConnection.isClosed(), true);
		equal(currentConnection.isClosed(), false);
		equal((await request("/sessions", other.cookie)).status, 401);
		deepEqual(await listSessionIds(current.cookie), [current.id]);
		equal((await request(`/sessions/${other.id}`, current.cookie, "DELETE")).status, 404);
	});

	test("does not reveal or revoke another user's session", async () => {
		const alice = await signIn("alice");
		const bob = await signIn("bob");
		const bobConnection = openCollabConnection("bob", bob.id);

		equal((await request(`/sessions/${bob.id}`, alice.cookie, "DELETE")).status, 404);

		equal(bobConnection.isClosed(), false);
		deepEqual(await listSessionIds(bob.cookie), [bob.id]);
	});

	test("refuses to revoke the current session", async () => {
		const { id, cookie } = await signIn("alice");
		equal((await request(`/sessions/${id}`, cookie, "DELETE")).status, 400);
		deepEqual(await listSessionIds(cookie), [id]);
	});

	test("revokes every other session of the user and keeps the current one", async () => {
		const current = await signIn("alice");
		const others = [await signIn("alice"), await signIn("alice")];
		const bob = await signIn("bob");
		const currentConnection = openCollabConnection("alice", current.id);
		const bobConnection = openCollabConnection("bob", bob.id);
		const otherConnections = others.map((session) => openCollabConnection("alice", session.id));

		equal((await request("/sessions", current.cookie, "DELETE")).status, 200);

		deepEqual(
			otherConnections.map((connection) => connection.isClosed()),
			[true, true],
		);
		equal(currentConnection.isClosed(), false);
		equal(bobConnection.isClosed(), false);
		deepEqual(await listSessionIds(current.cookie), [current.id]);
		deepEqual(await listSessionIds(bob.cookie), [bob.id]);
	});

	test("combines the consent and active tokens of each MCP client", async () => {
		const { cookie } = await signIn("alice");
		const consentedAt = new Date(Date.now() - 48 * HOUR);
		const refreshedAt = new Date(Date.now() - HOUR);
		addClient("assistant", "Assistant", "https://assistant.example");
		addConsent("alice", "assistant", ["presentations:read"], consentedAt);
		addToken("oauthRefreshToken", "alice", "assistant", {
			scopes: ["presentations:read", "offline_access"],
			createdAt: refreshedAt,
		});
		addToken("oauthAccessToken", "alice", "assistant", { createdAt: refreshedAt });
		addToken("oauthRefreshToken", "alice", "assistant", { revoked: true });
		addToken("oauthRefreshToken", "alice", "assistant", { expiresAt: refreshedAt });

		const response = await request("/mcp-clients", cookie);
		equal(response.status, 200);
		deepEqual((await response.json()).clients, [
			{
				clientId: "assistant",
				name: "Assistant",
				uri: "https://assistant.example",
				scopes: ["presentations:read", "offline_access"],
				createdAt: consentedAt.toISOString(),
				updatedAt: refreshedAt.toISOString(),
				hasOfflineAccess: true,
				activeTokenCount: 2,
			},
		]);
	});

	test("lists clients with only a consent or only an active token", async () => {
		const { cookie } = await signIn("alice");
		for (const clientId of ["consent-only", "token-only", "revoked-only", "expired-only", "bobs"]) {
			addClient(clientId);
		}
		addConsent("alice", "consent-only", ["presentations:read"]);
		addToken("oauthRefreshToken", "alice", "token-only");
		addToken("oauthRefreshToken", "alice", "revoked-only", { revoked: true });
		addToken("oauthAccessToken", "alice", "expired-only", {
			expiresAt: new Date(Date.now() - HOUR),
		});
		addConsent("bob", "bobs", ["presentations:read"]);
		addToken("oauthRefreshToken", "bob", "bobs");

		deepEqual((await listClientIds(cookie)).sort(), ["consent-only", "token-only"]);
	});

	test("revokes the consent, tokens and pending codes of one user and client", async () => {
		const alice = await signIn("alice");
		const bob = await signIn("bob");
		const clientId = "https://assistant.example/oauth/client.json";
		addClient(clientId);
		addClient("other");
		for (const [userId, id] of [
			["alice", clientId],
			["alice", "other"],
			["bob", clientId],
		]) {
			addConsent(userId, id, ["presentations:read"]);
			addToken("oauthRefreshToken", userId, id);
			addToken("oauthRefreshToken", userId, id, { revoked: true });
			addToken("oauthAccessToken", userId, id);
			const now = new Date().toISOString();
			db.prepare(
				"insert into verification (id,identifier,value,expiresAt,createdAt,updatedAt) values (?,?,?,?,?,?)",
			).run(
				`${userId} ${id}`,
				randomUUID(),
				JSON.stringify({ type: "authorization_code", userId, query: { client_id: id } }),
				now,
				now,
				now,
			);
		}
		db.prepare(
			"insert into verification (id,identifier,value,expiresAt,createdAt,updatedAt) values ('plain','plain','not json','','','')",
		).run();

		const path = `/mcp-clients/${encodeURIComponent(clientId)}`;
		equal((await request(path, alice.cookie, "DELETE")).status, 200);

		deepEqual(countGrants("alice", clientId), [0, 0, 0]);
		deepEqual(countGrants("alice", "other"), [1, 2, 1]);
		deepEqual(countGrants("bob", clientId), [1, 2, 1]);
		deepEqual(
			(db.prepare("select id from verification order by id").all() as Array<{ id: string }>).map(
				({ id }) => id,
			),
			["alice other", `bob ${clientId}`, "plain"],
		);
		deepEqual(await listClientIds(alice.cookie), ["other"]);
		deepEqual(await listClientIds(bob.cookie), [clientId]);
		equal((await request(path, alice.cookie, "DELETE")).status, 404);
	});

	test("does not reveal or revoke another user's MCP client", async () => {
		const alice = await signIn("alice");
		addClient("bobs");
		addConsent("bob", "bobs", ["presentations:read"]);
		addToken("oauthRefreshToken", "bob", "bobs");

		deepEqual(await listClientIds(alice.cookie), []);
		equal((await request("/mcp-clients/bobs", alice.cookie, "DELETE")).status, 404);
		deepEqual(countGrants("bob", "bobs"), [1, 1, 0]);
	});
});
