import { after, before, test } from "node:test";
import { equal } from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import * as Y from "yjs";

let tempDir: string;
let storage: typeof import("../projects/storage.ts");
let state: typeof import("./document-state.ts");
let content: typeof import("./document-content.ts");

before(async () => {
	tempDir = await mkdtemp(join(tmpdir(), "marp-test-document-state-"));
	process.env.DATA_PATH = tempDir;
	storage = await import("../projects/storage.ts");
	state = await import("./document-state.ts");
	content = await import("./document-content.ts");
});

after(async () => {
	await rm(tempDir, { recursive: true, force: true });
	delete process.env.DATA_PATH;
});

test("removes carriage returns from saved state in a way that merges with offline clients", async () => {
	const name = "project/crlf/old.md";
	const offline = new Y.Doc();
	offline.getText("content").insert(0, "\r\n# A\r\r\n\nlone\rend\r\n");
	await storage.saveDocumentContent(name, offline.getText("content").toJSON());
	await storage.saveDocumentBinary(name, Y.encodeStateAsUpdate(offline));

	const document = (await state.loadProjectDocument(name))!;
	equal(document.getText("content").toJSON(), "\n# A\n\nlone\rend\n");
	equal(await content.getCollabDocumentContent(name), "\n# A\n\nlone\rend\n");

	Y.applyUpdate(document, Y.encodeStateAsUpdate(offline));
	Y.applyUpdate(document, Y.encodeStateAsUpdate((await state.loadProjectDocument(name))!));
	equal(document.getText("content").toJSON(), "\n# A\n\nlone\rend\n");
});
