import { after, before, describe, test } from "node:test";
import { deepEqual, ok, rejects } from "node:assert/strict";
import { chmod, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Y from "yjs";
import { beginProjectSync, beginProjectWrite } from "./project-operations.ts";

describe("Project Content", () => {
	let tempDir: string;
	let content: typeof import("./project-content.ts");
	let storage: typeof import("./storage.ts");
	let collab: typeof import("../collab/hocuspocus.ts");
	let events: typeof import("../collab/project-events.ts");
	let messages: string[];

	before(async () => {
		tempDir = await mkdtemp(join(tmpdir(), "marp-project-content-"));
		process.env.DATA_PATH = tempDir;
		[content, storage, collab, events] = await Promise.all([
			import("./project-content.ts"),
			import("./storage.ts"),
			import("../collab/hocuspocus.ts"),
			import("../collab/project-events.ts"),
		]);
	});

	after(async () => {
		collab.collabServer.documents.clear();
		await rm(tempDir, { recursive: true, force: true });
		delete process.env.DATA_PATH;
	});

	function recordProjectEvents(projectId: string): void {
		messages = [];
		collab.collabServer.documents.clear();
		collab.collabServer.documents.set(`project/${projectId}/open.md`, {
			broadcastStateless(message: string) {
				messages.push(message);
			},
		} as never);
	}

	function expectSingleEvent(): void {
		deepEqual(messages, ["files-changed"]);
		messages.length = 0;
	}

	test("creates editable content and lists public content entries", async () => {
		recordProjectEvents("content-create");

		deepEqual(await content.createEditableProjectFile("content-create", "notes.md"), {
			id: "notes.md",
			label: "notes.md",
			type: "markdown",
			documentName: "project/content-create/notes.md",
		});
		expectSingleEvent();

		await content.createProjectFolder("content-create", "assets");
		expectSingleEvent();

		deepEqual(
			await content.saveBinaryProjectFile(
				"content-create",
				"assets/logo.png",
				new Uint8Array([1, 2, 3]),
			),
			{ id: "assets/logo.png", label: "assets/logo.png", type: "asset" },
		);
		expectSingleEvent();

		deepEqual(await content.listProjectContent("content-create"), [
			{ id: "assets", label: "assets", type: "folder" },
			{ id: "assets/logo.png", label: "assets/logo.png", type: "asset" },
			{
				id: "notes.md",
				label: "notes.md",
				type: "markdown",
				documentName: "project/content-create/notes.md",
			},
		]);
	});

	test("saves editable and binary uploads with one event each", async () => {
		recordProjectEvents("content-save");

		deepEqual(await content.saveEditableProjectFile("content-save", "theme.css", "body {}"), {
			id: "theme.css",
			label: "theme.css",
			type: "markdown",
			documentName: "project/content-save/theme.css",
		});
		expectSingleEvent();

		deepEqual(
			await content.saveBinaryProjectFile("content-save", "font.woff2", new Uint8Array([4, 5])),
			{ id: "font.woff2", label: "font.woff2", type: "asset" },
		);
		expectSingleEvent();
	});

	const load = (name: string) =>
		collab.collabServer.createDocument(name, new Request("http://localhost"), "socket", {
			isAuthenticated: true,
			readOnly: false,
		});
	const text = (document: { getText(key: string): { toJSON(): string } }) =>
		document.getText("content").toJSON();

	test("uploading over a deck updates open editors and the next load", async () => {
		const { collabServer } = collab;
		collabServer.documents.clear();
		const name = "project/content-replace/deck.md";

		await content.saveEditableProjectFile("content-replace", "deck.md", "# First\n");
		await collabServer.unloadDocument(await load(name));
		await content.saveEditableProjectFile("content-replace", "deck.md", "# Second\n");
		deepEqual(collabServer.documents.has(name), false);
		deepEqual(await storage.getDocumentContent(name), "# Second\n");
		deepEqual(text(await load(name)), "# Second\n");

		const editor = await collabServer.openDirectConnection(name);
		await content.saveEditableProjectFile("content-replace", "deck.md", "# Third\n");
		deepEqual(text(editor.document!), "# Third\n");
		await editor.disconnect();
		deepEqual(await storage.getDocumentContent(name), "# Third\n");
	});

	test("a deck deleted or renamed while it loads leaves no state for a later file", async () => {
		const { collabServer } = collab;
		collabServer.documents.clear();
		const removals = [
			() => content.deleteProjectContentFile("content-race", "dir/deck.md"),
			() => content.renameProjectContentFile("content-race", "dir/deck.md", "moved.md"),
			() => content.deleteProjectContentFolder("content-race", "dir"),
		];
		const name = "project/content-race/dir/deck.md";
		for (let run = 0; run < 90; run++) {
			await content.saveEditableProjectFile("content-race", "dir/deck.md", "old\n");
			const [loaded, removed] = await Promise.allSettled([load(name), removals[run % 3]!()]);
			deepEqual(removed, {
				status: "fulfilled",
				value: { ok: true, ...(run % 3 === 1 && { id: "dir/moved.md" }) },
			});
			if (loaded.status === "fulfilled") {
				await collabServer.unloadDocument(loaded.value);
			}
			const states = await readdir(join(tempDir, "presentations/content-race"), {
				recursive: true,
			});
			deepEqual(
				states.filter((file) => file.endsWith("deck.md.yjs")),
				[],
			);
			await storage.deleteProjectFolder("content-race", "dir");
		}
	});

	test("an upload ignores state left by an earlier file of the same name", async () => {
		const name = "project/content-orphan/deck.md";
		await storage.saveDocumentBinary(name, new Uint8Array([1, 2, 3]));
		await content.saveEditableProjectFile("content-orphan", "deck.md", "new\n");
		const document = await load(name);
		deepEqual(text(document), "new\n");
		await collab.collabServer.unloadDocument(document);
	});

	test("creating a file never overwrites an existing one", async () => {
		await content.saveEditableProjectFile("content-exists", "deck.md", "# Keep\n");
		await rejects(content.createEditableProjectFile("content-exists", "deck.md"), {
			code: "EEXIST",
		});
		deepEqual(await storage.getDocumentContent("project/content-exists/deck.md"), "# Keep\n");
	});

	test("a deck opens when its state cannot be saved", async () => {
		const name = "project/content-readonly/deck.md";
		await content.saveEditableProjectFile("content-readonly", "deck.md", "# Read\n");
		const directory = join(tempDir, "presentations/content-readonly");
		await chmod(directory, 0o555);
		try {
			const document = await load(name);
			deepEqual(text(document), "# Read\n");
			await collab.collabServer.unloadDocument(document);
		} finally {
			await chmod(directory, 0o755);
		}
	});

	test("CRLF files load with the line endings the editor counts", async () => {
		const name = "project/content-crlf/deck.md";
		await content.saveEditableProjectFile("content-crlf", "deck.md", "one\r\ntwo\r\n");
		const created = await load(name);
		deepEqual(text(created), "one\ntwo\n");
		await collab.collabServer.unloadDocument(created);

		const saved = new Y.Doc();
		saved.getText("content").insert(0, "\r\none\r\n\r\r\ntwo\rthree");
		await storage.saveDocumentBinary(name, Y.encodeStateAsUpdate(saved));
		saved.destroy();
		const existing = await load(name);
		deepEqual(text(existing), "\none\n\ntwo\rthree");
		await content.saveEditableProjectFile("content-crlf", "deck.md", "one\r\nthree\r\n");
		deepEqual(text(existing), "one\nthree\n");
	});

	test("closing an unedited CRLF deck keeps its file unchanged", async () => {
		const name = "project/content-crlf-flush/deck.md";
		await content.saveEditableProjectFile("content-crlf-flush", "deck.md", "one\r\ntwo\r\n");
		await load(name);
		await events.flushAndCloseProjectDocuments("content-crlf-flush");
		deepEqual(await storage.getDocumentContent(name), "one\r\ntwo\r\n");

		const editor = await collab.collabServer.openDirectConnection(name);
		await editor.transact((document) => document.getText("content").insert(0, "zero\n"));
		await editor.disconnect();
		deepEqual(await storage.getDocumentContent(name), "zero\none\ntwo\n");
	});

	test("many CRLF lines do not block the server", async () => {
		const name = "project/content-crlf-large/deck.md";
		await content.saveEditableProjectFile("content-crlf-large", "deck.md", "");
		const saved = new Y.Doc();
		saved.getText("content").insert(0, "\r\n".repeat(50_000));
		await storage.saveDocumentBinary(name, Y.encodeStateAsUpdate(saved));
		saved.destroy();
		const started = performance.now();
		const document = await load(name);
		const elapsed = performance.now() - started;
		deepEqual(text(document), "\n".repeat(50_000));
		ok(elapsed < 3_000, `loading took ${elapsed} ms`);
		await collab.collabServer.unloadDocument(document);
	});

	test("an upload admitted before a Git sync still reaches the deck", async () => {
		const name = "project/content-sync/deck.md";
		await content.saveEditableProjectFile("content-sync", "deck.md", "old\n");
		const finishWrite = beginProjectWrite("content-sync")!;
		const sync = beginProjectSync("content-sync")!;
		try {
			await content.saveEditableProjectFile("content-sync", "deck.md", "new\n");
			deepEqual(await storage.getDocumentContent(name), "new\n");
		} finally {
			finishWrite();
			sync.release();
		}
		const document = await load(name);
		deepEqual(text(document), "new\n");
		await collab.collabServer.unloadDocument(document);
	});

	test("renames and moves files and folders with one event only after success", async () => {
		recordProjectEvents("content-rename");
		await storage.saveDocumentContent("project/content-rename/slides.md", "# Deck");
		await storage.createProjectDir("content-rename", "archive/old");

		deepEqual(await content.renameProjectContentFile("content-rename", "slides.md", "deck.md"), {
			ok: true,
			id: "deck.md",
		});
		expectSingleEvent();

		deepEqual(await content.moveProjectContentFile("content-rename", "deck.md", "archive"), {
			ok: true,
			id: "archive/deck.md",
		});
		expectSingleEvent();

		deepEqual(await content.renameProjectContentFolder("content-rename", "archive/old", "new"), {
			ok: true,
			id: "archive/new",
		});
		expectSingleEvent();

		deepEqual(await content.renameProjectContentFile("content-rename", "missing.md", "new.md"), {
			ok: false,
		});
		deepEqual(await content.moveProjectContentFile("content-rename", "../missing.md", "archive"), {
			ok: false,
		});
		deepEqual(await content.renameProjectContentFolder("content-rename", "missing", "new"), {
			ok: false,
		});
		deepEqual(messages, []);
	});

	test("deletes files and folders with one event only after success", async () => {
		recordProjectEvents("content-delete");
		await storage.saveDocumentContent("project/content-delete/remove.md", "remove");
		await storage.createProjectDir("content-delete", "folder");

		deepEqual(await content.deleteProjectContentFile("content-delete", "remove.md"), { ok: true });
		expectSingleEvent();

		deepEqual(await content.deleteProjectContentFolder("content-delete", "folder"), { ok: true });
		expectSingleEvent();

		deepEqual(await content.deleteProjectContentFile("content-delete", "missing.md"), {
			ok: false,
		});
		deepEqual(await content.deleteProjectContentFolder("content-delete", "missing"), { ok: false });
		deepEqual(messages, []);
	});
});
