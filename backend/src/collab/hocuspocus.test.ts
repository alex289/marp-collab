import { after, afterEach, before, mock, test } from "node:test";
import { equal, ok, rejects } from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import * as encoding from "lib0/encoding";
import * as Y from "yjs";
import { REJECTED_UPDATE_REASON_PREFIX } from "../../../shared/collaboration.ts";

let tempDir: string;
let collab: typeof import("./hocuspocus.ts");
let operations: typeof import("../projects/project-operations.ts");
let storage: typeof import("../projects/storage.ts");
let logger: typeof import("../helpers/logger.ts").logger;

before(async () => {
	tempDir = await mkdtemp(join(tmpdir(), "marp-test-hocuspocus-"));
	process.env.DATA_PATH = tempDir;
	process.env.AUTH_SECRET = "hocuspocus-test-secret";
	collab = await import("./hocuspocus.ts");
	operations = await import("../projects/project-operations.ts");
	storage = await import("../projects/storage.ts");
	({ logger } = await import("../helpers/logger.ts"));
});

afterEach(() => {
	mock.restoreAll();
});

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

test("refuses unsupported edits with a reason the client recognizes", async () => {
	const documentName = "project/refusal/deck.md";
	const source = new Y.Doc();
	let update: Uint8Array | undefined;
	source.on("update", (next: Uint8Array) => {
		update = next;
	});
	source.getMap("junk").set("x", "y");
	const encoder = encoding.createEncoder();
	encoding.writeVarString(encoder, documentName);
	encoding.writeVarUint(encoder, 0);
	encoding.writeVarUint(encoder, 2);
	encoding.writeVarUint8Array(encoder, update!);

	await rejects(
		collab.collabServer.configuration.beforeHandleMessage!({
			connection: { readOnly: false },
			document: new Y.Doc(),
			documentName,
			update: encoding.toUint8Array(encoder),
		} as never),
		(error: { reason?: string }) =>
			error.reason === `${REJECTED_UPDATE_REASON_PREFIX}Unsupported document content`,
	);
});

test("drops changes Yjs queued and asks the client to resync", async () => {
	const source = new Y.Doc();
	const updates: Uint8Array[] = [];
	source.on("update", (update: Uint8Array) => updates.push(update));
	source.getText("content").insert(0, "a");
	source.getText("content").insert(1, "b");
	const document = new Y.Doc();
	// The second edit depends on the first, so Yjs queues it.
	Y.applyUpdate(document, updates[1]!);
	const closed: Array<{ reason: string }> = [];

	await collab.collabServer.configuration.afterHandleMessage!({
		connection: { close: (event: { reason: string }) => closed.push(event) },
		document,
		documentName: "project/pending/deck.md",
		update: new Uint8Array(1),
	} as never);

	equal(document.store.pendingStructs, null);
	equal(closed.length, 1);
	equal(closed[0]!.reason.startsWith(REJECTED_UPDATE_REASON_PREFIX), false);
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
