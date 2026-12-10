import { after, afterEach, before, mock, test } from "node:test";
import { equal, ok, rejects } from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import * as Y from "yjs";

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

	// An empty message keeps Hocuspocus from printing the error with its stack.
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
