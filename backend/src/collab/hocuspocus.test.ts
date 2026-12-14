import { after, afterEach, before, mock, test } from "node:test";
import { equal, ok, rejects } from "node:assert/strict";
import type { Database } from "better-sqlite3";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import * as Y from "yjs";
import { Connection, Document, OutgoingMessage } from "@hocuspocus/server";

let tempDir: string;
let collab: typeof import("./hocuspocus.ts");
let operations: typeof import("../projects/project-operations.ts");
let storage: typeof import("../projects/storage.ts");
let connections: typeof import("./connections.ts");
let authModule: typeof import("../auth.ts");
let db: Database;
let logger: typeof import("../helpers/logger.ts").logger;

before(async () => {
	tempDir = await mkdtemp(join(tmpdir(), "marp-test-hocuspocus-"));
	process.env.DATA_PATH = tempDir;
	process.env.AUTH_SECRET = "hocuspocus-test-secret";
	collab = await import("./hocuspocus.ts");
	operations = await import("../projects/project-operations.ts");
	storage = await import("../projects/storage.ts");
	connections = await import("./connections.ts");
	authModule = await import("../auth.ts");
	db = (await import("../db/db.ts")).db;

	const now = new Date().toISOString();
	for (const id of ["collab-owner", "collab-member"]) {
		db.prepare(
			"insert into user (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, ?, ?, ?)",
		).run(id, id, `${id}@example.com`, 1, now, now);
	}
	({ logger } = await import("../helpers/logger.ts"));
});

afterEach(() => {
	mock.restoreAll();
});

function createProject(projectId: string, collaborator?: { readOnly: boolean }) {
	const now = new Date().toISOString();
	db.prepare(
		"insert into project (id, name, createdAt, updatedAt, ownerId) values (?, ?, ?, ?, ?)",
	).run(projectId, projectId, now, now, "collab-owner");
	if (collaborator) {
		db.prepare(
			"insert into project_collaborator (projectId, userId, readOnly, createdAt) values (?, ?, ?, ?)",
		).run(projectId, "collab-member", collaborator.readOnly ? 1 : 0, now);
	}
}

function createSession(sessionId: string) {
	const now = new Date();
	db.prepare(
		"insert into session (id, expiresAt, token, createdAt, updatedAt, userId) values (?, ?, ?, ?, ?, ?)",
	).run(
		sessionId,
		new Date(now.getTime() + 60 * 60_000).toISOString(),
		`${sessionId}-token`,
		now.toISOString(),
		now.toISOString(),
		"collab-member",
	);
}

async function connect(projectId: string, sessionId: string, readOnly = false) {
	const connection = {
		readOnly,
		closeCalls: 0,
		webSocket: {
			close() {
				connection.closeCalls += 1;
			},
		},
		onClose: () => connection,
	};
	await collab.collabServer.configuration.connected!({
		socketId: `${projectId}-${sessionId}-socket`,
		documentName: `project/${projectId}/deck.md`,
		context: { userId: "collab-member", sessionId },
		connection,
		connectionConfig: { readOnly, isAuthenticated: true },
	} as never);
	return connection;
}

after(async () => {
	await rm(tempDir, { recursive: true, force: true });
	delete process.env.DATA_PATH;
	delete process.env.AUTH_SECRET;
});

test("refuses to load or store project documents while the project syncs with Git", async () => {
	const documentName = "project/syncing/deck.md";
	await storage.saveDocumentContent(documentName, "pulled");
	const document = new Y.Doc();
	document.getText("content").insert(0, "stale");

	const sync = operations.beginProjectSync("syncing")!;
	try {
		await rejects(collab.collabServer.configuration.onLoadDocument!({ documentName } as never), {
			reason: "Project is syncing with Git",
		});
		await collab.collabServer.configuration.onStoreDocument!({ documentName, document } as never);
		equal(await storage.getDocumentContent(documentName), "pulled");
	} finally {
		sync.release();
		document.destroy();
	}
});

test("makes a connection read-only and closes it when access is revoked while it loads", async () => {
	createProject("revoked-while-loading");
	createSession("revoked-session");

	const connection = await connect("revoked-while-loading", "revoked-session");

	equal(connection.readOnly, true);
	equal(connection.closeCalls, 1);
});

test("rejects updates queued before a revoked connection finished loading", async () => {
	createProject("queued-update");
	createSession("queued-session");
	const documentName = "project/queued-update/deck.md";
	const document = new Document(documentName);
	const context = { userId: "collab-member", sessionId: "queued-session" };
	let closeCalls = 0;
	const webSocket = {
		readyState: 1,
		send: () => undefined,
		close() {
			closeCalls += 1;
		},
	};
	const connection = new Connection(
		webSocket as never,
		new Request("http://localhost"),
		document,
		"queued-update-socket",
		context,
	);
	// Wire hooks the way Hocuspocus does for client connections.
	connection.beforeHandleMessage((_, update) =>
		collab.collabServer.hooks("beforeHandleMessage", { context, document, update } as never),
	);
	connection.beforeSync((_, payload) =>
		collab.collabServer.hooks("beforeSync", { context, document, ...payload } as never),
	);

	const edit = new Y.Doc();
	try {
		edit.getText("content").insert(0, "edit");
		// Hocuspocus hands queued messages to the connection right before the `connected` hooks run.
		connection.handleMessage(
			new OutgoingMessage(documentName)
				.createSyncMessage()
				.writeUpdate(Y.encodeStateAsUpdate(edit))
				.toUint8Array(),
		);
		await collab.collabServer.hooks("connected", {
			socketId: "queued-update-socket",
			documentName,
			context,
			connection,
			connectionConfig: { readOnly: false, isAuthenticated: true },
		} as never);
		await connection.waitForPendingMessages();

		equal(document.getText("content").toJSON(), "");
		equal(connection.readOnly, true);
		equal(closeCalls, 1);
	} finally {
		edit.destroy();
		document.destroy();
	}
});

test("makes a connection read-only and closes it when it was downgraded while it loads", async () => {
	createProject("downgraded-while-loading", { readOnly: true });
	createSession("downgraded-session");

	const connection = await connect("downgraded-while-loading", "downgraded-session");

	equal(connection.readOnly, true);
	equal(connection.closeCalls, 1);
});

test("makes a connection read-only and closes it when its session ended while it loads", async () => {
	createProject("signed-out-while-loading", { readOnly: false });

	const connection = await connect("signed-out-while-loading", "missing-session");

	equal(connection.readOnly, true);
	equal(connection.closeCalls, 1);
});

test("closes open connections when their session is deleted", async () => {
	createProject("session-deleted", { readOnly: false });
	createSession("deleted-session");
	createSession("kept-session");

	const deleted = await connect("session-deleted", "deleted-session");
	const kept = await connect("session-deleted", "kept-session");
	equal(deleted.closeCalls, 0);
	equal(deleted.readOnly, false);

	const authContext = await authModule.auth.$context;
	await authContext.internalAdapter.deleteSession("deleted-session-token");

	equal(deleted.readOnly, true);
	equal(deleted.closeCalls, 1);
	equal(kept.closeCalls, 0);
	connections.unregisterProjectConnection("session-deleted-kept-session-socket");
});

test("logs denied authentication quietly and counts it toward closing the connection", async () => {
	const error = mock.method(logger, "error", () => undefined);
	const debug = mock.method(logger, "debug", () => undefined);
	let closed = 0;
	const accessDenials = new collab.CollabAccessDenials(() => {
		closed += 1;
	}, 2);
	const authenticate = (documentName: string) =>
		collab.collabServer.configuration.onAuthenticate!({
			requestHeaders: new Headers(),
			documentName,
			connectionConfig: { readOnly: false, isAuthenticated: false },
			context: { accessDenials },
		} as never);

	await rejects(authenticate("project/one/deck.md"), (thrown: Error) => thrown.message === "");
	equal(closed, 0);
	await rejects(authenticate("project/two/deck.md"));

	equal(closed, 1);
	equal(error.mock.callCount(), 0);
	equal(debug.mock.callCount(), 2);
	const [fields] = debug.mock.calls[0].arguments as unknown as [Record<string, unknown>];
	equal(fields.reason, "Unauthorized");
	equal("err" in fields, false);
});

test("closes the connection once when the denial limit is reached", () => {
	let closed = 0;
	const accessDenials = new collab.CollabAccessDenials(() => {
		closed += 1;
	}, 3);

	equal(accessDenials.record(), false);
	equal(accessDenials.record(), false);
	equal(accessDenials.record(), true);
	equal(accessDenials.record(), false);
	equal(closed, 1);
});

test("does not count Git sync rejections and logs unexpected failures as errors", () => {
	const error = mock.method(logger, "error", () => undefined);
	mock.method(logger, "debug", () => undefined);
	let closed = 0;
	const context = {
		accessDenials: new collab.CollabAccessDenials(() => {
			closed += 1;
		}, 1),
	};

	collab.handleAuthenticationFailure(
		Object.assign(new Error(), { reason: "Project is syncing with Git" }),
		{ documentName: "project/syncing/deck.md", context },
	);
	equal(error.mock.callCount(), 0);

	const failure = new Error("Database unavailable");
	collab.handleAuthenticationFailure(failure, { documentName: "project/broken/deck.md", context });

	equal(closed, 0);
	equal(error.mock.callCount(), 1);
	const [fields] = error.mock.calls[0].arguments as unknown as [Record<string, unknown>];
	ok(fields.err === failure);
});
