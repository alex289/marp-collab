import { describe, test, before, after, mock, type TestContext } from "node:test";
import { deepEqual, equal, ok, rejects } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { Readable } from "node:stream";
import {
	beginProjectRepositoryOperation,
	beginProjectSync,
} from "../../projects/project-operations.ts";
import { Document } from "@hocuspocus/server";
import git from "isomorphic-git";
import { Hono } from "hono";
import { ZipArchive } from "archiver";
import { captureAuditEvents } from "../../helpers/capture-audit-events.ts";
import type { HonoVariables } from "../../types.ts";

async function readAll(stream: Readable): Promise<Buffer> {
	const chunks: Buffer[] = [];
	for await (const chunk of stream) {
		chunks.push(Buffer.from(chunk));
	}
	return Buffer.concat(chunks);
}

async function buildZipFile(
	name: string,
	entries: { name: string; content: string }[],
): Promise<File> {
	const archive = new ZipArchive({ zlib: { level: 9 } });
	for (const entry of entries) {
		archive.append(entry.content, { name: entry.name });
	}
	await archive.finalize();
	const buffer = await readAll(archive);
	return new File([new Uint8Array(buffer)], name, { type: "application/zip" });
}

describe("projects routes", () => {
	let tempDir: string;
	let db: typeof import("../../db/db.ts").db;
	let app: Hono<{ Variables: HonoVariables }>;
	let files: typeof import("../../projects/storage.ts");
	let getProjectById: typeof import("../../db/models/project.ts").getProjectById;

	before(async () => {
		mock.method(git, "listServerRefs", () => Promise.resolve([]));
		tempDir = await mkdtemp(join(tmpdir(), "marp-test-projects-route-"));
		process.env.DATA_PATH = tempDir;
		process.env.AUTH_SECRET = "test-project-routes-secret";

		(await import("../../projects/git-process.ts")).runGitTasksInProcess();
		const dbModule = await import("../../db/db.ts");
		const projectsRouter = (await import("./projects.ts")).default;
		const projectModel = await import("../../db/models/project.ts");
		files = await import("../../projects/storage.ts");
		getProjectById = projectModel.getProjectById;

		db = dbModule.db;
		const now = new Date().toISOString();
		db.prepare(
			"insert into user (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, ?, ?, ?)",
		).run("user-1", "Test User", "test@example.com", 1, now, now);
		for (const [id, name, email] of [
			["route-writer", "Route Writer", "route-writer@example.com"],
			["route-reader", "Route Reader", "route-reader@example.com"],
			["route-outsider", "Route Öutsider", "route-outsider@example.com"],
		]) {
			db.prepare(
				"insert into user (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, ?, ?, ?)",
			).run(id, name, email, 1, now, now);
		}
		projectModel.createProject({
			id: "upload-proj",
			name: "Upload Project",
			ownerId: "user-1",
		});
		projectModel.createProject({
			id: "owner-only-proj",
			name: "Owner-only Project",
			ownerId: "user-1",
		});
		db.prepare(
			"insert into project_collaborator (projectId, userId, readOnly, createdAt) values (?, ?, ?, ?)",
		).run("upload-proj", "route-writer", 0, now);
		db.prepare(
			"insert into project_collaborator (projectId, userId, readOnly, createdAt) values (?, ?, ?, ?)",
		).run("upload-proj", "route-reader", 1, now);
		db.prepare("update user set image = ? where id = ?").run("owner.png", "user-1");
		db.prepare("update user set image = ? where id = ?").run("writer.png", "route-writer");
		await files.createProjectDir("upload-proj", "assets");

		app = new Hono<{ Variables: HonoVariables }>();
		app.use("*", async (c, next) => {
			const userId = c.req.header("x-test-user-id");
			c.set(
				"user",
				userId
					? ({
							id: userId,
							name: userId,
							email: `${userId}@example.com`,
						} as HonoVariables["user"])
					: null,
			);
			c.set("session", null);
			await next();
		});
		app.route("/", projectsRouter);
		const { StorageQuotaError } = await import("../../projects/storage-quota.ts");
		// Mirrors the application's error handler.
		app.onError((err, c) =>
			err instanceof StorageQuotaError
				? c.json({ error: err.message }, 413)
				: c.text("Internal Server Error", 500),
		);
	});

	after(async () => {
		db?.close();
		await rm(tempDir, { recursive: true, force: true });
		delete process.env.DATA_PATH;
		delete process.env.AUTH_SECRET;
	});

	function requestJson(path: string, method: "POST" | "PATCH", body: object, userId = "user-1") {
		return app.request(path, {
			method,
			headers: { "content-type": "application/json", "x-test-user-id": userId },
			body: JSON.stringify(body),
		});
	}

	async function createFolder(name: string, userId = "user-1", parentId: string | null = null) {
		const response = await requestJson("/folders", "POST", { name, parentId }, userId);
		equal(response.status, 201);
		const { folder } = (await response.json()) as {
			folder: { id: string; name: string; parentId: string | null };
		};
		return folder;
	}

	test("covers check access before cache hits and refresh when the first slide changes", async (t) => {
		const route = "/upload-proj/cover";
		const read = (id: string) => app.request(route, { headers: { "x-test-user-id": id } });
		equal((await app.request(route)).status, 401);
		equal((await read("stranger")).status, 403);
		const name = "project/upload-proj/presentation.md";
		await files.saveDocumentContent(name, "# Cover\n\n---\n\n# Private notes");
		try {
			const render = t.mock.method(
				globalThis,
				"fetch",
				async (_url: string, options: RequestInit) => {
					const form = options.body as FormData;
					equal(form.get("format"), "jpeg");
					equal(form.get("width"), "640");
					const html = await (form.get("files") as File).text();
					ok(!html.includes("Private notes"));
					return new Response(html.includes("Updated cover title") ? "changed" : "cover", {
						headers: { "Content-Type": "image/jpeg" },
					});
				},
			);
			const { Marp } = await import("@marp-team/marp-core/full");
			const marp = t.mock.method(Marp.prototype, "render");
			const [result, duplicate] = await Promise.all([read("user-1"), read("route-reader")]);
			equal(await duplicate.text(), "cover");
			equal(result.headers.get("cache-control"), "private, no-cache");
			const etag = result.headers.get("etag");
			ok(etag);
			const revalidate = (id: string) =>
				app.request(route, {
					headers: { "x-test-user-id": id, "if-none-match": etag },
				});
			equal((await revalidate("stranger")).status, 403);
			equal((await revalidate("user-1")).status, 304);
			equal(await result.text(), "cover");
			equal((await read("stranger")).status, 403);
			equal(await (await read("route-reader")).text(), "cover");
			equal(render.mock.callCount(), 1);
			equal(marp.mock.callCount(), 1);
			await files.saveDocumentContent(name, "# Cover\n\n---\n\n# Updated notes");
			equal((await revalidate("route-reader")).status, 304);
			equal(render.mock.callCount(), 1);
			await files.saveDocumentContent(name, "# Updated cover title");
			equal(await (await revalidate("route-reader")).text(), "changed");
			equal(render.mock.callCount(), 2);
		} finally {
			await files.deleteProjectFile("upload-proj", "presentation.md");
		}
	});

	test("cover revalidation follows included Markdown and replacement images", async (t) => {
		const read = () =>
			app.request("/upload-proj/cover", { headers: { "x-test-user-id": "user-1" } });
		const render = t.mock.method(globalThis, "fetch", () =>
			Promise.resolve(new Response("cover", { headers: { "Content-Type": "image/jpeg" } })),
		);
		try {
			await files.saveDocumentContent(
				"project/upload-proj/presentation.md",
				"<!-- @include: part.md -->",
			);
			await files.saveDocumentContent(
				"project/upload-proj/part.md",
				"# Hello\n![Photo](photo.png)",
			);
			await files.saveProjectFile("upload-proj", "photo.png", new Uint8Array([1]));
			equal((await read()).status, 200);
			equal((await read()).status, 200);
			equal(render.mock.callCount(), 1);
			await files.saveProjectFile("upload-proj", "photo.png", new Uint8Array([2, 3]));
			equal((await read()).status, 200);
			equal(render.mock.callCount(), 2);
			await files.saveDocumentContent("project/upload-proj/part.md", "# Bye");
			equal((await read()).status, 200);
			equal(render.mock.callCount(), 3);
		} finally {
			for (const id of ["presentation.md", "part.md", "photo.png"]) {
				await files.deleteProjectFile("upload-proj", id);
			}
		}
	});

	test("a cold cache reuses verified covers, refreshes edits and recovers from interrupted writes", async (t) => {
		const id = "cold-cover";
		const name = `project/${id}/presentation.md`;
		const dir = join(tempDir, "cache", "covers", id);
		const render = t.mock.method(globalThis, "fetch", () =>
			Promise.resolve(new Response("jpeg", { headers: { "Content-Type": "image/jpeg" } })),
		);
		const { Marp } = await import("@marp-team/marp-core/full");
		const marp = t.mock.method(Marp.prototype, "render");
		let instance = 0;
		const readCold = async () => {
			const url = new URL("../../projects/cover.ts", import.meta.url);
			url.searchParams.set("instance", String(++instance));
			const cold: typeof import("../../projects/cover.ts") = await import(url.href);
			const cover = await cold.getPresentationCover(id);
			ok(cover);
			equal(new TextDecoder().decode(cover.image), "jpeg");
			return cover.etag;
		};
		await files.saveDocumentContent(name, "# Introduction");
		const etag = await readCold();
		equal(await readCold(), etag);
		equal(marp.mock.callCount(), 1);
		equal(render.mock.callCount(), 1);
		deepEqual(
			(await files.getDeckFiles(id)).map((file) => file.id),
			["presentation.md"],
		);
		await files.saveDocumentContent(name, "# New title");
		await readCold();
		equal(render.mock.callCount(), 2);
		await writeFile(join(dir, "cover.jpg"), "incomplete");
		await readCold();
		equal(render.mock.callCount(), 3);
		await writeFile(join(dir, "cover.json"), "{");
		await readCold();
		equal(render.mock.callCount(), 4);
		await files.deleteProjectDirectory(id);
		await rejects(stat(dir), { code: "ENOENT" });
		await files.writeCoverCache(id, "{}", new Uint8Array([0]));
		await rejects(stat(dir), { code: "ENOENT" });
	});

	test("stops a PDF export when the client leaves or asks only for headers", async (t) => {
		const { headRequestMiddleware } = await import("../../middleware/head-request-middleware.ts");
		await files.saveDocumentContent("project/upload-proj/export.md", "# Export");
		const exportApp = new Hono();
		exportApp.use(headRequestMiddleware);
		exportApp.route("/", app);
		let cancelled = 0;
		t.mock.method(globalThis, "fetch", () => {
			const body = new ReadableStream({
				pull: (controller) => controller.enqueue(new Uint8Array(1024)),
				cancel: () => {
					cancelled++;
				},
			});
			return Promise.resolve(new Response(body));
		});
		const request = (method: string) =>
			exportApp.request("/upload-proj/export/pdf/export.md", {
				method,
				headers: { "x-test-user-id": "user-1" },
			});

		equal((await request("HEAD")).status, 200);
		const download = (await request("GET")).body!.getReader();
		await download.read();
		await download.cancel();
		await new Promise((resolve) => setTimeout(resolve, 50));

		equal(cancelled, 2);
	});

	test("missing decks have no cover", async () => {
		const response = await app.request("/owner-only-proj/cover", {
			headers: { "x-test-user-id": "user-1" },
		});
		equal(response.status, 204);
	});

	test("manages folders and returns their presentations to the top level on deletion", async () => {
		const folder = await createFolder("  Workshops  ");
		equal(folder.name, "Workshops");
		equal((await requestJson("/folders", "POST", { name: "Workshops" })).status, 409);

		const otherFolder = await createFolder("Archive");
		const folderPath = `/folders/${folder.id}`;
		equal((await requestJson(folderPath, "PATCH", { name: otherFolder.name })).status, 409);
		equal((await requestJson(folderPath, "PATCH", { name: "Upcoming workshops" })).status, 200);

		const before = getProjectById("upload-proj");
		const move = await requestJson("/upload-proj/folder", "PATCH", { folderId: folder.id });
		equal(move.status, 200);
		const headers = { "x-test-user-id": "user-1" };
		const response = await app.request("/", { headers });
		const { projects, folders } = (await response.json()) as {
			projects: { id: string; folderId: string | null }[];
			folders: { id: string; name: string }[];
		};
		deepEqual(
			folders.find(({ id }) => id === folder.id),
			{
				id: folder.id,
				name: "Upcoming workshops",
				parentId: null,
			},
		);
		equal(projects.find(({ id }) => id === "upload-proj")?.folderId, folder.id);

		equal((await app.request(folderPath, { method: "DELETE", headers })).status, 200);
		deepEqual(getProjectById("upload-proj"), before);
		ok((await stat(join(tempDir, "presentations", "upload-proj", "assets"))).isDirectory());
	});

	test("scopes nested folder names and rehomes presentations when deleting a leaf", async () => {
		const parent = await createFolder("Series");
		const child = await createFolder("Series", "user-1", parent.id);
		equal(child.parentId, parent.id);
		equal(
			(await requestJson("/folders", "POST", { name: child.name, parentId: parent.id })).status,
			409,
		);
		equal(
			(
				await requestJson(
					"/folders",
					"POST",
					{ name: "Other", parentId: parent.id },
					"route-writer",
				)
			).status,
			404,
		);
		const grandchild = await createFolder("Deep folder", "user-1", child.id);
		equal(grandchild.parentId, child.id);
		const projectFolderPath = "/upload-proj/folder";
		equal((await requestJson(projectFolderPath, "PATCH", { folderId: grandchild.id })).status, 200);
		const headers = { "x-test-user-id": "user-1" };
		const remove = (id: string) => app.request(`/folders/${id}`, { method: "DELETE", headers });
		equal((await remove(child.id)).status, 409);
		equal(getProjectById("upload-proj")?.folderId, grandchild.id);
		equal((await remove(grandchild.id)).status, 200);
		equal(getProjectById("upload-proj")?.folderId, child.id);
		equal((await remove(child.id)).status, 200);
		equal(getProjectById("upload-proj")?.folderId, parent.id);
		equal((await remove(parent.id)).status, 200);
	});

	test("scopes folder metadata and changes to the folder and presentation owner", async () => {
		const folder = await createFolder("Private workshops");
		const otherFolder = await createFolder("Private workshops", "route-writer");
		const projectFolderPath = "/upload-proj/folder";
		equal(
			(await requestJson(projectFolderPath, "PATCH", { folderId: folder.id }, "route-writer"))
				.status,
			403,
		);
		equal(
			(await requestJson(projectFolderPath, "PATCH", { folderId: otherFolder.id })).status,
			404,
		);
		equal(getProjectById("upload-proj")?.folderId, null);
		equal((await requestJson(projectFolderPath, "PATCH", { folderId: folder.id })).status, 200);

		const headers = { "x-test-user-id": "route-writer" };
		const list = await app.request("/", { headers });
		const { folders, sharedProjects } = (await list.json()) as {
			folders: { id: string; name: string }[];
			sharedProjects: { projectId: string; folderId?: string }[];
		};
		deepEqual(folders, [otherFolder]);
		const shared = sharedProjects.find(({ projectId }) => projectId === "upload-proj");
		ok(shared);
		equal(shared.folderId, undefined);
		const detail = await app.request("/upload-proj", { headers });
		equal(((await detail.json()) as { folderId: string | null }).folderId, null);
		const folderPath = `/folders/${folder.id}`;
		equal(
			(await requestJson(folderPath, "PATCH", { name: "Other name" }, "route-writer")).status,
			404,
		);
		equal((await app.request(folderPath, { method: "DELETE", headers })).status, 404);
		equal((await requestJson(projectFolderPath, "PATCH", { folderId: null })).status, 200);
		equal(getProjectById("upload-proj")?.folderId, null);
	});

	test("creates and imports presentations directly into an owned folder", async () => {
		const { id: folderId } = await createFolder("Incoming decks");
		const response = await requestJson("/", "POST", { name: "Workshop", folderId });
		equal(response.status, 200);
		const { projectId } = (await response.json()) as { projectId: string };
		equal(getProjectById(projectId)?.folderId, folderId);

		const formData = new FormData();
		formData.append("name", "Imported workshop");
		formData.append("folderId", folderId);
		formData.append(
			"file",
			await buildZipFile("workshop.zip", [{ name: "presentation.md", content: "# Workshop" }]),
		);
		const imported = await app.request("/import", {
			method: "POST",
			headers: { "x-test-user-id": "user-1" },
			body: formData,
		});
		equal(imported.status, 200);
		const importedBody = (await imported.json()) as { projectId: string };
		equal(getProjectById(importedBody.projectId)?.folderId, folderId);

		const presentationsDir = join(tempDir, "presentations");
		const before = await readdir(presentationsDir);
		const forbidden = await requestJson(
			"/",
			"POST",
			{ name: "Workshop", folderId },
			"route-writer",
		);
		equal(forbidden.status, 404);
		deepEqual((await readdir(presentationsDir)).sort(), before.sort());
	});

	test("serves current Markdown to collaborators and denies outsiders", async () => {
		await files.saveDocumentContent("project/upload-proj/chapters/read.md", "# Saved");
		const url = "/upload-proj/files/chapters/read.md";
		for (const userId of ["user-1", "route-writer", "route-reader"]) {
			const response = await app.request(url, { headers: { "x-test-user-id": userId } });
			equal(response.status, 200);
			equal(response.headers.get("cache-control"), "no-store");
			equal(await response.text(), "# Saved");
		}
		for (const userId of ["route-outsider", ""]) {
			const response = await app.request(url, { headers: { "x-test-user-id": userId } });
			ok(response.status === 401 || response.status === 403);
		}
		const missing = await app.request("/upload-proj/files/missing.md", {
			headers: { "x-test-user-id": "user-1" },
		});
		equal(missing.status, 404);
		await files.createProjectDir("upload-proj", "folder.md");
		for (const path of ["folder.md", "chapters/read.md/child.md"]) {
			const response = await app.request(`/upload-proj/files/${path}`, {
				headers: { "x-test-user-id": "user-1" },
			});
			equal(response.status, 404);
		}

		const { collabServer } = await import("../../collab/hocuspocus.ts");
		const doc = "project/upload-proj/chapters/read.md";
		collabServer.documents.set(doc, { getText: () => ({ toJSON: () => "# Live edits" }) } as never);
		try {
			const response = await app.request(url, { headers: { "x-test-user-id": "route-reader" } });
			equal(await response.text(), "# Live edits");
		} finally {
			collabServer.documents.delete(doc);
		}
	});

	test("creates a project with the default template", async () => {
		const response = await app.request("/", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				"x-test-user-id": "user-1",
			},
			body: JSON.stringify({ name: "Default Project" }),
		});

		equal(response.status, 200);
		const body = (await response.json()) as { projectId: string };
		ok(body.projectId);

		const markdown = await files.getDocumentContent(`project/${body.projectId}/presentation.md`);
		ok(markdown?.includes("theme: default"));

		const deckFiles = await files.getDeckFiles(body.projectId);
		ok(!deckFiles.some((file) => file.id.startsWith("theme/")));
	});

	test("creates a project with the whs template, seeding theme assets", async () => {
		const response = await app.request("/", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				"x-test-user-id": "user-1",
			},
			body: JSON.stringify({ name: "WHS Project", template: "whs" }),
		});

		equal(response.status, 200);
		const body = (await response.json()) as { projectId: string };
		ok(body.projectId);

		const markdown = await files.getDocumentContent(`project/${body.projectId}/presentation.md`);
		ok(markdown?.includes("theme: whs"));

		const css = await files.getDocumentContent(`project/${body.projectId}/theme/theme.css`);
		ok(css?.includes("@theme whs"));

		const deckFiles = await files.getDeckFiles(body.projectId);
		ok(deckFiles.some((file) => file.id === "theme/whs-logo.svg"));
	});

	test("rejects an unknown template value", async () => {
		const response = await app.request("/", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				"x-test-user-id": "user-1",
			},
			body: JSON.stringify({ name: "Bad Template Project", template: "does-not-exist" }),
		});

		equal(response.status, 400);
	});

	test("uploads a file into a destination folder", async () => {
		const formData = new FormData();
		formData.append("destination", "assets");
		formData.append(
			"file",
			new File(["section { color: red; }"], "Theme File.css", { type: "text/css" }),
		);

		const response = await app.request("/upload-proj/files/upload", {
			method: "POST",
			headers: { "x-test-user-id": "user-1" },
			body: formData,
		});

		equal(response.status, 200);
		const body = (await response.json()) as {
			file: { id: string; label: string; type: string; documentName?: string };
		};
		equal(body.file.id, "assets/theme-file.css");
		equal(body.file.label, "assets/theme-file.css");
		equal(body.file.type, "markdown");
		equal(body.file.documentName, "project/upload-proj/assets/theme-file.css");
		equal(
			await files.getDocumentContent("project/upload-proj/assets/theme-file.css"),
			"section { color: red; }",
		);

		const deckFiles = await files.getDeckFiles("upload-proj");
		ok(deckFiles.some((file) => file.id === "assets/theme-file.css"));
	});

	test("an upload replaces a document that already has collaboration state", async () => {
		const { getCollabDocumentContent } = await import("../../collab/document-content.ts");
		const { loadProjectDocument, persistDocument } = await import("../../collab/document-state.ts");
		const name = "project/upload-proj/replaced.md";
		await files.saveDocumentContent(name, "# Old");
		await persistDocument(name, (await loadProjectDocument(name))!);
		const formData = new FormData();
		formData.append("file", new File(["# New"], "replaced.md", { type: "text/markdown" }));

		const response = await app.request("/upload-proj/files/upload", {
			method: "POST",
			headers: { "x-test-user-id": "user-1" },
			body: formData,
		});

		equal(response.status, 200);
		equal(await files.getDocumentContent(name), "# New");
		equal(await getCollabDocumentContent(name), "# New");
		await files.deleteProjectFile("upload-proj", "replaced.md");
	});

	test("creating a file or folder never replaces an existing entry", async () => {
		const name = "project/upload-proj/taken.md";
		await files.saveDocumentContent(name, "# Keep");

		equal((await requestJson("/upload-proj/files", "POST", { name: "taken.md" })).status, 409);
		equal((await requestJson("/upload-proj/folders", "POST", { name: "taken.md" })).status, 409);

		equal(await files.getDocumentContent(name), "# Keep");
		await files.deleteProjectFile("upload-proj", "taken.md");
	});

	test("rejects hidden names for new files and folders", async () => {
		equal((await requestJson("/upload-proj/files", "POST", { name: ".notes.md" })).status, 400);
		equal((await requestJson("/upload-proj/folders", "POST", { name: "a/.b" })).status, 400);
	});

	test("does not serve a folder as a file", async () => {
		const response = await app.request("/upload-proj/files/assets", {
			headers: { "x-test-user-id": "user-1" },
		});
		equal(response.status, 404);
	});

	test("a project with a theme but no default deck uses its Markdown for the cover", async (t) => {
		const render = t.mock.method(
			globalThis,
			"fetch",
			async (_url: string, options: RequestInit) => {
				const html = await ((options.body as FormData).get("files") as File).text();
				ok(html.includes("Real deck"));
				return new Response("cover", { headers: { "Content-Type": "image/jpeg" } });
			},
		);
		const { createProject } = await import("../../db/models/project.ts");
		createProject({ id: "theme-cover-proj", name: "Theme cover", ownerId: "user-1" });
		await files.saveDocumentContent("project/theme-cover-proj/a.css", "section { color: teal; }");
		await files.saveDocumentContent("project/theme-cover-proj/talk.md", "# Real deck");

		const response = await app.request("/theme-cover-proj/cover", {
			headers: { "x-test-user-id": "user-1" },
		});

		equal(response.status, 200);
		equal(render.mock.callCount(), 1);
	});

	test("rejects an upload destination with unsupported characters", async () => {
		const formData = new FormData();
		formData.append("destination", "bad:*");
		formData.append("file", new File(["# Bad"], "bad.md", { type: "text/markdown" }));

		const response = await app.request("/upload-proj/files/upload", {
			method: "POST",
			headers: { "x-test-user-id": "user-1" },
			body: formData,
		});

		equal(response.status, 400);
		const body = (await response.json()) as { error?: string };
		equal(body.error, "Invalid upload destination");
	});

	test("rejects an unauthenticated file listing", async () => {
		const response = await app.request("/upload-proj/files");
		equal(response.status, 401);
		deepEqual(await response.json(), { error: "Unauthorized" });
	});

	test("allows a read-only collaborator to list files", async () => {
		const response = await app.request("/upload-proj/files", {
			headers: { "x-test-user-id": "route-reader" },
		});
		equal(response.status, 200);
	});

	test("rejects a read-only collaborator creating a file", async () => {
		const response = await app.request("/upload-proj/files", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				"x-test-user-id": "route-reader",
			},
			body: JSON.stringify({ name: "blocked.md" }),
		});
		equal(response.status, 403);
		deepEqual(await response.json(), {
			error: "You do not have write access to this project",
		});
	});

	test("returns unconfigured Git settings to the project owner", async () => {
		const response = await app.request("/upload-proj/git", {
			headers: { "x-test-user-id": "user-1" },
		});

		equal(response.status, 200);
		deepEqual(await response.json(), {
			configured: false,
			remoteUrl: null,
			branch: "main",
			folder: "",
			hasCredentials: false,
			username: null,
		});
	});

	test("allows a collaborator with write access to use Git sync", async () => {
		const response = await app.request("/upload-proj/git", {
			headers: { "x-test-user-id": "route-writer" },
		});

		equal(response.status, 200);
		deepEqual(await response.json(), {
			configured: false,
			remoteUrl: null,
			branch: "main",
			folder: "",
			hasCredentials: false,
			username: null,
		});
	});

	test("rejects Git sync for a read-only collaborator", async () => {
		const response = await app.request("/upload-proj/git", {
			headers: { "x-test-user-id": "route-reader" },
		});

		equal(response.status, 403);
		deepEqual(await response.json(), {
			error: "You do not have write access to this project",
		});
	});

	test("requires a credential-free HTTPS Git remote", async () => {
		const response = await app.request("/upload-proj/git", {
			method: "PUT",
			headers: {
				"content-type": "application/json",
				"x-test-user-id": "user-1",
			},
			body: JSON.stringify({
				remoteUrl: "http://token@example.com/repo.git",
				branch: "main",
			}),
		});

		equal(response.status, 400);
	});

	test("rejects a non-owner collaborator configuring Git sync", async () => {
		const response = await app.request("/upload-proj/git", {
			method: "PUT",
			headers: {
				"content-type": "application/json",
				"x-test-user-id": "route-writer",
			},
			body: JSON.stringify({
				remoteUrl: "https://example.com/repo.git",
				branch: "main",
			}),
		});

		equal(response.status, 403);
		deepEqual(await response.json(), {
			error: "Only the project owner can perform this action",
		});
	});

	test("saves Git settings and credentials for later requests", async () => {
		const response = await app.request("/owner-only-proj/git", {
			method: "PUT",
			headers: {
				"content-type": "application/json",
				"x-test-user-id": "user-1",
			},
			body: JSON.stringify({
				remoteUrl: "https://example.com/slides.git",
				branch: "main",
				username: "git-user",
				token: "secret-token",
			}),
		});

		equal(response.status, 200);
		deepEqual(await response.json(), {
			configured: true,
			remoteUrl: "https://example.com/slides.git",
			branch: "main",
			folder: "",
			hasCredentials: true,
			username: "git-user",
		});

		const reload = await app.request("/owner-only-proj/git", {
			headers: { "x-test-user-id": "user-1" },
		});
		deepEqual(await reload.json(), {
			configured: true,
			remoteUrl: "https://example.com/slides.git",
			branch: "main",
			folder: "",
			hasCredentials: true,
			username: "git-user",
		});
	});

	test("lets only the owner disconnect Git sync and forget the access token", async () => {
		const forbidden = await app.request("/upload-proj/git", {
			method: "DELETE",
			headers: { "x-test-user-id": "route-writer" },
		});
		equal(forbidden.status, 403);

		const response = await app.request("/owner-only-proj/git", {
			method: "DELETE",
			headers: { "x-test-user-id": "user-1" },
		});
		equal(response.status, 200);
		const disconnected = {
			configured: false,
			remoteUrl: null,
			branch: "main",
			folder: "",
			hasCredentials: false,
			username: null,
		};
		deepEqual(await response.json(), disconnected);

		const reload = await app.request("/owner-only-proj/git", {
			headers: { "x-test-user-id": "user-1" },
		});
		deepEqual(await reload.json(), disconnected);
	});

	test("rejects push for a read-only collaborator", async () => {
		const response = await app.request("/upload-proj/git/push", {
			method: "POST",
			headers: { "x-test-user-id": "route-reader" },
		});

		equal(response.status, 403);
		deepEqual(await response.json(), {
			error: "You do not have write access to this project",
		});
	});

	test("allows a collaborator with write access to push", async () => {
		const response = await app.request("/upload-proj/git/push", {
			method: "POST",
			headers: { "x-test-user-id": "route-writer" },
		});

		equal(response.status, 409);
		deepEqual(await response.json(), { error: "Git sync is not configured" });
	});

	test("audits project creation, import, sharing and deletion with the acting user", async (t) => {
		const events = captureAuditEvents(t);
		const headers = { "x-test-user-id": "user-1" };
		const created = await requestJson("/", "POST", { name: "Audited" });
		const { projectId } = (await created.json()) as { projectId: string };

		const formData = new FormData();
		formData.set("name", "Audited import");
		formData.set(
			"file",
			await buildZipFile("project.zip", [{ name: "presentation.md", content: "# Imported" }]),
		);
		const imported = await app.request("/import", { method: "POST", headers, body: formData });
		const { projectId: importedId } = (await imported.json()) as { projectId: string };

		const collaborators = `/${projectId}/collaborators`;
		const share = { email: "route-reader@example.com", readOnly: true };
		equal((await requestJson(collaborators, "POST", share)).status, 200);
		equal(
			(await requestJson(`${collaborators}/route-reader`, "PATCH", { readOnly: false })).status,
			200,
		);
		equal(
			(await app.request(`${collaborators}/route-reader`, { method: "DELETE", headers })).status,
			200,
		);
		for (const [userId, status] of [
			["route-writer", 403],
			["user-1", 200],
		] as const) {
			const deleted = await app.request(`/${projectId}`, {
				method: "DELETE",
				headers: { "x-test-user-id": userId },
			});
			equal(deleted.status, status);
		}

		deepEqual(
			events.map(({ event, actorUserId, targetId }) => [event, actorUserId, targetId]),
			[
				["project.created", "user-1", projectId],
				["project.imported", "user-1", importedId],
				["project.collaborator.added", "user-1", projectId],
				["project.collaborator.updated", "user-1", projectId],
				["project.collaborator.removed", "user-1", projectId],
				["project.deleted", "user-1", projectId],
			],
		);
	});

	test("audits Git connection changes without the stored credentials", async (t) => {
		const events = captureAuditEvents(t);
		const headers = { "content-type": "application/json", "x-test-user-id": "user-1" };
		const save = (branch: string) =>
			app.request("/owner-only-proj/git", {
				method: "PUT",
				headers,
				body: JSON.stringify({
					remoteUrl: "https://example.com/slides.git",
					branch,
					username: "git-user",
					token: "secret-token",
				}),
			});
		equal((await save("main")).status, 200);
		equal((await save("slides")).status, 200);
		for (let index = 0; index < 2; index += 1) {
			const response = await app.request("/owner-only-proj/git", { method: "DELETE", headers });
			equal(response.status, 200);
		}

		const common = {
			level: "info",
			audit: true,
			outcome: "success",
			actorUserId: "user-1",
			targetType: "project",
			targetId: "owner-only-proj",
		};
		const remote = "https://example.com/slides.git";
		deepEqual(events, [
			{
				...common,
				event: "project.git.connected",
				detail: { remote, branch: "main", hasCredentials: true },
			},
			{
				...common,
				event: "project.git.updated",
				detail: { remote, branch: "slides", hasCredentials: true },
			},
			{ ...common, event: "project.git.disconnected" },
		]);
	});

	test("disconnects a damaged Git repository", async () => {
		const gitDirectory = join(
			files.getProjectDirectoryPath("owner-only-proj"),
			".git/repository/.git",
		);
		await mkdir(gitDirectory, { recursive: true });
		const response = await app.request("/owner-only-proj/git", {
			method: "DELETE",
			headers: { "x-test-user-id": "user-1" },
		});
		equal(response.status, 200);
		await rejects(stat(gitDirectory));
	});

	test("distinguishes a collaborator from an outsider when managing collaborators", async () => {
		const collaboratorResponse = await app.request("/upload-proj/collaborators", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				"x-test-user-id": "route-writer",
			},
			body: JSON.stringify({ email: "route-outsider@example.com", readOnly: false }),
		});
		equal(collaboratorResponse.status, 403);
		deepEqual(await collaboratorResponse.json(), {
			error: "Only the project owner can perform this action",
		});

		const outsiderResponse = await app.request("/upload-proj/collaborators", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				"x-test-user-id": "route-outsider",
			},
			body: JSON.stringify({ email: "route-reader@example.com", readOnly: false }),
		});
		equal(outsiderResponse.status, 403);
		deepEqual(await outsiderResponse.json(), {
			error: "Project not found or access denied",
		});
	});

	test("lists the project owner without collaborators", async () => {
		const response = await app.request("/owner-only-proj/collaborators", {
			headers: { "x-test-user-id": "user-1" },
		});

		equal(response.status, 200);
		const body = (await response.json()) as {
			owner: { userId: string; userName: string; userImage: string | null };
			collaborators: unknown[];
		};
		deepEqual(body.owner, {
			userId: "user-1",
			userName: "Test User",
			userImage: "owner.png",
		});
		deepEqual(body.collaborators, []);
	});

	test("lets only the owner search for eligible collaborators and add a match", async () => {
		const path = "/upload-proj/collaborators";
		const search = `${path}/candidates`;
		const owner = { "x-test-user-id": "user-1" };
		for (const userId of ["route-writer", "route-reader", "route-outsider"]) {
			const denied = await app.request(`${search}?q=route`, {
				headers: { "x-test-user-id": userId },
			});
			equal(denied.status, 403);
		}
		equal((await app.request(`${search}?q=route`)).status, 401);
		equal((await app.request(`${search}?q=r`, { headers: owner })).status, 400);

		const matches = [{ name: "Route Öutsider", email: "route-outsider@example.com" }];
		for (const query of ["ROUTE OUT", "EXAMPLE.COM"]) {
			const response = await app.request(`${search}?${new URLSearchParams({ q: query })}`, {
				headers: owner,
			});
			equal(response.status, 200);
			equal(response.headers.get("cache-control"), "no-store");
			deepEqual(await response.json(), matches);
		}

		const response = await app.request(path, {
			method: "POST",
			headers: { ...owner, "content-type": "application/json" },
			body: JSON.stringify({ email: matches[0]!.email, readOnly: true }),
		});
		equal(response.status, 200);
		try {
			const afterAdd = await app.request(`${search}?q=outsider`, { headers: owner });
			deepEqual(await afterAdd.json(), []);
		} finally {
			const removed = await app.request(`${path}/route-outsider`, {
				method: "DELETE",
				headers: owner,
			});
			equal(removed.status, 200);
		}
	});

	test("lists stored collaborator avatars", async () => {
		const response = await app.request("/upload-proj/collaborators", {
			headers: { "x-test-user-id": "user-1" },
		});

		equal(response.status, 200);
		const body = (await response.json()) as {
			collaborators: Array<{
				userId: string;
				userImage: string | null;
			}>;
		};
		const writer = body.collaborators.find(
			(collaborator) => collaborator.userId === "route-writer",
		);
		equal(writer?.userImage, "writer.png");
	});

	test("rejects a delete from a non-owner collaborator without touching project files", async () => {
		const writerResponse = await app.request("/upload-proj", {
			method: "DELETE",
			headers: { "x-test-user-id": "route-writer" },
		});
		equal(writerResponse.status, 404);

		const readerResponse = await app.request("/upload-proj", {
			method: "DELETE",
			headers: { "x-test-user-id": "route-reader" },
		});
		equal(readerResponse.status, 404);

		ok(getProjectById("upload-proj"));
		ok((await stat(join(tempDir, "presentations", "upload-proj", "assets"))).isDirectory());
	});

	test("imports a project from a zip file", async () => {
		const formData = new FormData();
		formData.append("name", "Imported Project");
		formData.append(
			"file",
			await buildZipFile("export.zip", [
				{ name: "presentation.md", content: "# Imported" },
				{ name: "theme/style.css", content: "body {}" },
			]),
		);

		const response = await app.request("/import", {
			method: "POST",
			headers: { "x-test-user-id": "user-1" },
			body: formData,
		});

		equal(response.status, 200);
		const body = (await response.json()) as { projectId: string };
		ok(body.projectId);

		const project = getProjectById(body.projectId);
		equal(project?.name, "Imported Project");
		equal(project?.ownerId, "user-1");

		equal(
			await files.getDocumentContent(`project/${body.projectId}/presentation.md`),
			"# Imported",
		);
	});

	test("rejects an unauthenticated import request", async () => {
		const formData = new FormData();
		formData.append("name", "Nope");
		formData.append("file", await buildZipFile("export.zip", [{ name: "a.md", content: "# A" }]));

		const response = await app.request("/import", { method: "POST", body: formData });
		equal(response.status, 401);
	});

	test("rejects an import zip containing a disallowed file type and creates no project", async () => {
		const formData = new FormData();
		formData.append("name", "Bad Import");
		formData.append(
			"file",
			await buildZipFile("export.zip", [
				{ name: "presentation.md", content: "# Slide" },
				{ name: "payload.exe", content: "evil" },
			]),
		);

		const response = await app.request("/import", {
			method: "POST",
			headers: { "x-test-user-id": "user-1" },
			body: formData,
		});

		equal(response.status, 400);
		const body = (await response.json()) as { error?: string };
		ok(body.error?.toLowerCase().includes("file type not allowed"));
	});

	test("cleans up the imported directory when creating the project record fails", async () => {
		const presentationsDir = join(tempDir, "presentations");
		const entriesBefore = await readdir(presentationsDir);

		const formData = new FormData();
		formData.append("name", "Orphan Candidate");
		formData.append(
			"file",
			await buildZipFile("export.zip", [{ name: "presentation.md", content: "# Slide" }]),
		);

		const response = await app.request("/import", {
			method: "POST",
			// A missing owner triggers a foreign-key error after the staged directory has moved.
			headers: { "x-test-user-id": "user-without-db-row" },
			body: formData,
		});

		equal(response.status, 400);

		const entriesAfter = await readdir(presentationsDir);
		deepEqual(entriesAfter.sort(), entriesBefore.sort());
	});
	test("rejects invalid remote settings without saving them", async (t) => {
		t.mock.method(git, "listServerRefs", () => Promise.reject(new Error("401")));
		const response = await app.request("/owner-only-proj/git", {
			method: "PUT",
			headers: { "content-type": "application/json", "x-test-user-id": "user-1" },
			body: JSON.stringify({
				remoteUrl: "https://example.com/missing.git",
				branch: "main",
				token: "invalid",
			}),
		});
		equal(response.status, 400);
		ok(((await response.json()) as { error: string }).error.includes("Check the URL"));
	});

	test("rejects project file mutations while Git sync is running", async () => {
		const sync = beginProjectSync("upload-proj");
		ok(sync);
		try {
			const response = await app.request("/upload-proj/files", {
				method: "POST",
				headers: { "content-type": "application/json", "x-test-user-id": "user-1" },
				body: JSON.stringify({ name: "racing.md" }),
			});
			equal(response.status, 409);
		} finally {
			sync.release();
		}
	});

	test("rejects repository folder traversal", async () => {
		for (const folder of [
			"../private",
			"/absolute",
			".git",
			"slides/../private",
			"slides/.git",
			"slides\\private",
		]) {
			const response = await app.request("/owner-only-proj/git", {
				method: "PUT",
				headers: { "content-type": "application/json", "x-test-user-id": "user-1" },
				body: JSON.stringify({ remoteUrl: "https://example.com/repo.git", branch: "main", folder }),
			});
			equal(response.status, 400);
		}
	});
	test("saves Git settings without interrupting editors, but not during a sync", async (t) => {
		const { collabServer } = await import("../../collab/hocuspocus.ts");
		const document = new Document("project/owner-only-proj/__presence");
		const messages: string[] = [];
		t.mock.method(document, "broadcastStateless", (payload: string) => {
			messages.push(payload);
		});
		collabServer.documents.set(document.name, document);
		const save = () =>
			app.request("/owner-only-proj/git", {
				method: "PUT",
				headers: { "content-type": "application/json", "x-test-user-id": "user-1" },
				body: JSON.stringify({ remoteUrl: "https://example.com/slides.git", branch: "main" }),
			});
		try {
			equal((await save()).status, 200);
			equal(messages.length, 0);

			const sync = beginProjectSync("owner-only-proj");
			ok(sync);
			try {
				equal((await save()).status, 409);
			} finally {
				sync.release();
			}
		} finally {
			collabServer.documents.delete(document.name);
			document.destroy();
		}
	});

	test("does not restore an inherited Git token rotated during remote verification", async (t) => {
		const { createProject } = await import("../../db/models/project.ts");
		const projectId = "git-credential-rotation";
		createProject({ id: projectId, name: "Git Credential Rotation", ownerId: "user-1" });
		const save = (token?: string) =>
			app.request(`/${projectId}/git`, {
				method: "PUT",
				headers: { "content-type": "application/json", "x-test-user-id": "user-1" },
				body: JSON.stringify({
					remoteUrl: "https://example.com/slides.git",
					branch: "main",
					token,
				}),
			});
		equal((await save("original-token")).status, 200);

		const { promise: checking, resolve: startChecking } = Promise.withResolvers<void>();
		const { promise: checked, resolve: finishChecking } = Promise.withResolvers<void>();
		t.mock.method(
			git,
			"listServerRefs",
			async (options: Parameters<typeof git.listServerRefs>[0]) => {
				const auth = await options.onAuth?.("https://example.com/slides.git", {});
				if (auth?.password === "original-token") {
					startChecking();
					await checked;
				}
				return [];
			},
		);
		const pending = Promise.resolve(save());
		try {
			const paused = await Promise.race([checking.then(() => true), pending.then(() => false)]);
			ok(paused, "the settings request should verify the saved token");
			equal((await save("rotated-token")).status, 200);
		} finally {
			finishChecking();
		}
		equal((await pending).status, 409);
	});

	test("does not recreate a project deleted while its Git settings were being checked", async (t) => {
		const { createProject } = await import("../../db/models/project.ts");
		createProject({ id: "deleted-git-proj", name: "Deleted Git Project", ownerId: "user-1" });
		const projectDir = await files.getProjectDirectory("deleted-git-proj");
		const headers = { "content-type": "application/json", "x-test-user-id": "user-1" };

		const release = beginProjectRepositoryOperation("deleted-git-proj");
		ok(release);
		try {
			const busy = await app.request("/deleted-git-proj", { method: "DELETE", headers });
			equal(busy.status, 409);
		} finally {
			release();
		}

		const { promise: checking, resolve: startChecking } = Promise.withResolvers<void>();
		const { promise: checked, resolve: finishChecking } = Promise.withResolvers<void>();
		t.mock.method(git, "listServerRefs", async () => {
			startChecking();
			await checked;
			return [];
		});
		const save = app.request("/deleted-git-proj/git", {
			method: "PUT",
			headers,
			body: JSON.stringify({
				remoteUrl: "https://example.com/slides.git",
				branch: "main",
				token: "secret-access-token",
			}),
		});
		await checking;
		equal((await app.request("/deleted-git-proj", { method: "DELETE", headers })).status, 200);
		finishChecking();

		equal((await save).status, 404);
		await rejects(stat(projectDir), { code: "ENOENT" });
	});

	test("rejects Git remotes with a query or fragment", async () => {
		for (const remoteUrl of [
			"https://example.com/repo.git?x=1",
			"https://example.com/repo.git#x",
		]) {
			const response = await app.request("/owner-only-proj/git", {
				method: "PUT",
				headers: { "content-type": "application/json", "x-test-user-id": "user-1" },
				body: JSON.stringify({ remoteUrl, branch: "main" }),
			});
			equal(response.status, 400);
		}
	});

	test("broadcasts sync completion after a failed Git action so every editor can reconnect", async (t) => {
		const { collabServer } = await import("../../collab/hocuspocus.ts");
		const document = new Document("project/upload-proj/__presence");
		const messages: string[] = [];
		t.mock.method(document, "broadcastStateless", (payload: string) => {
			messages.push(payload);
		});
		collabServer.documents.set(document.name, document);
		const gitActions = await import("../../projects/git-actions.ts");
		const push = () =>
			app.request("/upload-proj/git/push", {
				method: "POST",
				headers: { "x-test-user-id": "user-1" },
			});
		try {
			// Without a repository the push fails before editors are disconnected.
			equal((await push()).status, 409);
			equal(messages.length, 0);

			await gitActions.configureProjectGit(
				{
					projectId: "upload-proj",
					remoteUrl: "https://example.com/slides.git",
					branch: "main",
					credentials: {},
				},
				"owner",
			);
			t.mock.method(git, "listServerRefs", () => Promise.reject(new Error("offline")));
			ok((await push()).status >= 400);
			ok(messages.includes("git-sync-finished"));
		} finally {
			await gitActions.disconnectProjectGit("upload-proj", "user-1");
			collabServer.documents.delete(document.name);
			document.destroy();
		}
	});

	test("includes the presentation name in default Git push and pull commits", async (t) => {
		const remote = join(tempDir, "commit-message-remote");
		await mkdir(remote, { recursive: true });
		const run = (dir: string, ...args: string[]) =>
			execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" }).trim();
		run(remote, "init", "-b", "main");
		run(remote, "config", "receive.denyCurrentBranch", "ignore");

		t.mock.method(git, "listServerRefs", () => {
			try {
				const oid = run(remote, "rev-parse", "--verify", "--quiet", "refs/heads/main");
				return Promise.resolve([{ ref: "refs/heads/main", oid }]);
			} catch {
				return Promise.resolve([]);
			}
		});
		t.mock.method(git, "fetch", ({ dir }: { dir: string }) => {
			run(dir, "fetch", remote, "+main:refs/remotes/origin/main");
			return Promise.resolve();
		});
		t.mock.method(git, "push", ({ dir }: { dir: string }) => {
			run(dir, "push", remote, "main");
			return Promise.resolve();
		});

		const created = await app.request("/", {
			method: "POST",
			headers: { "content-type": "application/json", "x-test-user-id": "user-1" },
			body: JSON.stringify({ name: "Roadmap Deck" }),
		});
		equal(created.status, 200);
		const { projectId } = (await created.json()) as { projectId: string };

		try {
			const configure = await app.request(`/${projectId}/git`, {
				method: "PUT",
				headers: { "content-type": "application/json", "x-test-user-id": "user-1" },
				body: JSON.stringify({
					remoteUrl: "https://example.com/slides.git",
					branch: "main",
					folder: "roadmap",
				}),
			});
			equal(configure.status, 200);

			const push = await app.request(`/${projectId}/git/push`, {
				method: "POST",
				headers: { "x-test-user-id": "user-1" },
			});
			equal(push.status, 200);
			equal(run(remote, "log", "-1", "--format=%s"), "Sync project files: Roadmap Deck");

			const rename = await app.request(`/${projectId}`, {
				method: "PATCH",
				headers: { "content-type": "application/json", "x-test-user-id": "user-1" },
				body: JSON.stringify({ name: "Q4 Roadmap" }),
			});
			equal(rename.status, 200);

			await files.saveDocumentContent(`project/${projectId}/slides.md`, "# Q4 Roadmap\n");
			const pull = await app.request(`/${projectId}/git/pull`, {
				method: "POST",
				headers: { "x-test-user-id": "user-1" },
			});
			equal(pull.status, 200);

			const secondPush = await app.request(`/${projectId}/git/push`, {
				method: "POST",
				headers: { "x-test-user-id": "user-1" },
			});
			equal(secondPush.status, 200);
			const secondPushBody = (await secondPush.json()) as {
				committed: boolean;
				pushed: boolean;
			};
			equal(secondPushBody.committed, false);
			equal(secondPushBody.pushed, true);
			equal(run(remote, "log", "-1", "--format=%s"), "Sync project files: Q4 Roadmap");
		} finally {
			await app.request(`/${projectId}`, {
				method: "DELETE",
				headers: { "x-test-user-id": "user-1" },
			});
		}
	});

	test("enforces read and write permissions for global project search and replace", async () => {
		await files.saveDocumentContent("project/upload-proj/search-a.md", "# Global Needle");
		await files.saveDocumentContent("project/upload-proj/search-b.css", "/* needle style */");

		for (const userId of ["user-1", "route-writer", "route-reader"]) {
			const response = await app.request("/upload-proj/search", {
				method: "POST",
				headers: { "content-type": "application/json", "x-test-user-id": userId },
				body: JSON.stringify({ query: "needle" }),
			});
			equal(response.status, 200);
			const body = (await response.json()) as {
				totalMatches: number;
				files: Array<{ fileId: string }>;
			};
			equal(body.totalMatches, 2);
			deepEqual(
				body.files.map((file) => file.fileId),
				["search-a.md", "search-b.css"],
			);
		}

		for (const userId of ["route-outsider", ""]) {
			const response = await app.request("/upload-proj/search", {
				method: "POST",
				headers: { "content-type": "application/json", "x-test-user-id": userId },
				body: JSON.stringify({ query: "needle" }),
			});
			ok(response.status === 401 || response.status === 403);
		}

		const readerReplace = await app.request("/upload-proj/search/replace", {
			method: "POST",
			headers: { "content-type": "application/json", "x-test-user-id": "route-reader" },
			body: JSON.stringify({ mode: "all", query: "needle", replacement: "pin" }),
		});
		equal(readerReplace.status, 403);

		const writerReplace = await app.request("/upload-proj/search/replace", {
			method: "POST",
			headers: { "content-type": "application/json", "x-test-user-id": "route-writer" },
			body: JSON.stringify({ mode: "all", query: "needle", replacement: "pin" }),
		});
		equal(writerReplace.status, 200);
		deepEqual(await writerReplace.json(), {
			replacedMatches: 2,
			updatedFiles: ["search-a.md", "search-b.css"],
		});
		equal(await files.getDocumentContent("project/upload-proj/search-a.md"), "# Global pin");
		equal(await files.getDocumentContent("project/upload-proj/search-b.css"), "/* pin style */");

		const singleReplace = await app.request("/upload-proj/search/replace", {
			method: "POST",
			headers: { "content-type": "application/json", "x-test-user-id": "user-1" },
			body: JSON.stringify({
				mode: "one",
				fileId: "search-a.md",
				match: { startOffset: 9, endOffset: 12, matchedText: "pin" },
				replacement: "hook",
			}),
		});
		equal(singleReplace.status, 200);
		equal(await files.getDocumentContent("project/upload-proj/search-a.md"), "# Global hook");

		const staleSingle = await app.request("/upload-proj/search/replace", {
			method: "POST",
			headers: { "content-type": "application/json", "x-test-user-id": "user-1" },
			body: JSON.stringify({
				mode: "one",
				fileId: "search-a.md",
				match: { startOffset: 9, endOffset: 12, matchedText: "pin" },
				replacement: "stale",
			}),
		});
		equal(staleSingle.status, 409);

		const emptyQuery = await app.request("/upload-proj/search", {
			method: "POST",
			headers: { "content-type": "application/json", "x-test-user-id": "user-1" },
			body: JSON.stringify({ query: "" }),
		});
		equal(emptyQuery.status, 400);
	});

	describe("storage quota", () => {
		const asset = (name: string, bytes: number) =>
			new File([new Uint8Array(bytes)], name, { type: "image/png" });

		function upload(projectId: string, file: File, userId = "user-1") {
			const formData = new FormData();
			formData.append("file", file);
			return app.request(`/${projectId}/files/upload`, {
				method: "POST",
				headers: { "x-test-user-id": userId },
				body: formData,
			});
		}

		/** Sets user-1's quota to its current usage plus `headroom` bytes. */
		async function limitStorage(t: TestContext, headroom: number) {
			const quota = await import("../../projects/storage-quota.ts");
			const { getProjectsByOwnerId } = await import("../../db/models/project.ts");
			for (const project of getProjectsByOwnerId("user-1")) {
				quota.invalidateProjectStorageUsage(project.id);
			}
			const usage = await quota.getUserStorageUsage("user-1");
			process.env.MAX_USER_STORAGE_MB = String((usage + headroom) / 1024 / 1024);
			t.after(() => {
				delete process.env.MAX_USER_STORAGE_MB;
			});
		}

		test("counts freed space as soon as files are deleted", async (t) => {
			equal((await upload("upload-proj", asset("quota-freed.png", 64 * 1024))).status, 200);
			await limitStorage(t, 1024);
			equal((await upload("owner-only-proj", asset("quota-new.png", 32 * 1024))).status, 413);

			const deleted = await app.request("/upload-proj/files/quota-freed.png", {
				method: "DELETE",
				headers: { "x-test-user-id": "user-1" },
			});
			equal(deleted.status, 200);
			equal((await upload("owner-only-proj", asset("quota-new.png", 32 * 1024))).status, 200);
		});

		test("lets users over the quota create empty files and folders", async (t) => {
			await limitStorage(t, -1024);
			equal((await upload("upload-proj", asset("quota-over.png", 10))).status, 413);
			const file = await requestJson("/upload-proj/files", "POST", { name: "quota-empty.md" });
			equal(file.status, 200);
			const folder = await requestJson("/upload-proj/folders", "POST", { name: "quota-folder" });
			equal(folder.status, 200);
		});

		test("checks a user's writes against the quota one at a time", async (t) => {
			const quota = await import("../../projects/storage-quota.ts");
			await limitStorage(t, 48 * 1024);
			const write = (projectId: string, fileId: string) => () =>
				files.saveProjectFile(projectId, fileId, new Uint8Array(32 * 1024));
			const firstWrite = Promise.withResolvers<void>();
			const first = quota.writeWithinProjectLimits(
				"upload-proj",
				"quota-race-a.png",
				32 * 1024,
				async () => {
					await firstWrite.promise;
					await write("upload-proj", "quota-race-a.png")();
				},
			);
			let secondSettled = false;
			const second = (async () => {
				try {
					await quota.writeWithinProjectLimits(
						"owner-only-proj",
						"quota-race-b.png",
						32 * 1024,
						write("owner-only-proj", "quota-race-b.png"),
					);
				} finally {
					secondSettled = true;
				}
			})();
			await new Promise((resolve) => setTimeout(resolve, 50));
			equal(secondSettled, false);

			firstWrite.resolve();
			await first;
			await rejects(second, quota.StorageQuotaError);
		});

		test("checks an import against the quota again before publishing it", async (t) => {
			const quota = await import("../../projects/storage-quota.ts");
			const { provisionProjectFromZip } = await import("../../projects/project-provisioning.ts");
			const { getProjectsByOwnerId } = await import("../../db/models/project.ts");
			await limitStorage(t, 48 * 1024);
			const allowance = await quota.getRemainingUserStorage("user-1");
			const zip = await buildZipFile("raced.zip", [
				{ name: "raced.png", content: "x".repeat(32 * 1024) },
			]);
			const uploadWrite = Promise.withResolvers<void>();
			const uploading = quota.writeWithinProjectLimits(
				"upload-proj",
				"quota-import-race.png",
				32 * 1024,
				async () => {
					await uploadWrite.promise;
					await files.saveProjectFile(
						"upload-proj",
						"quota-import-race.png",
						new Uint8Array(32 * 1024),
					);
				},
			);
			let importSettled = false;
			const importing = (async () => {
				try {
					return await provisionProjectFromZip(
						{ name: "Raced import", ownerId: "user-1" },
						new Uint8Array(await zip.arrayBuffer()),
						allowance,
					);
				} finally {
					importSettled = true;
				}
			})();
			await new Promise((resolve) => setTimeout(resolve, 50));
			equal(importSettled, false);

			uploadWrite.resolve();
			await uploading;
			await rejects(importing, quota.StorageQuotaError);
			equal(
				getProjectsByOwnerId("user-1").some((project) => project.name === "Raced import"),
				false,
			);
			deepEqual(
				(await readdir(join(tempDir, "presentations"))).filter((name) =>
					name.startsWith("staging-"),
				),
				[],
			);
		});

		test(
			"limits how many uploads one user sends at once, before reading them",
			{ timeout: 10_000 },
			async () => {
				const encoded = new Response(
					(() => {
						const formData = new FormData();
						formData.append("file", asset("quota-slow.png", 16));
						return formData;
					})(),
				);
				const contentType = encoded.headers.get("content-type")!;
				const bytes = new Uint8Array(await encoded.arrayBuffer());
				const gates: PromiseWithResolvers<void>[] = [];
				async function slowUpload() {
					const gate = Promise.withResolvers<void>();
					gates.push(gate);
					const body = new ReadableStream<Uint8Array>({
						async pull(controller) {
							await gate.promise;
							controller.enqueue(bytes);
							controller.close();
						},
					});
					return await app.request("/owner-only-proj/files/upload", {
						method: "POST",
						headers: { "content-type": contentType, "x-test-user-id": "user-1" },
						body,
						duplex: "half",
					} as RequestInit);
				}

				const slow = [slowUpload(), slowUpload()];
				await new Promise((resolve) => setImmediate(resolve));
				const refused = await upload("owner-only-proj", asset("quota-refused.png", 16));
				equal(refused.status, 429);
				// Other users keep their own slots.
				equal(
					(await upload("upload-proj", asset("quota-other.png", 16), "route-writer")).status,
					200,
				);

				for (const gate of gates) {
					gate.resolve();
				}
				deepEqual(
					(await Promise.all(slow)).map((response) => response.status),
					[200, 200],
				);
				equal((await upload("owner-only-proj", asset("quota-after.png", 16))).status, 200);
			},
		);
	});

	test("handles HEAD, byte Range, If-Range, and 304 for large assets without leaking handles", async () => {
		const size = 2 * 1024 * 1024;
		const payload = new Uint8Array(size);
		for (let i = 0; i < 64; i += 1) {
			payload[i] = i;
		}
		await files.saveProjectFile("upload-proj", "assets/large-video.mp4", payload);

		const headResponse = await app.request("/upload-proj/files/assets/large-video.mp4", {
			method: "HEAD",
			headers: { "x-test-user-id": "user-1" },
		});
		equal(headResponse.status, 200);
		equal(headResponse.headers.get("content-length"), String(size));
		equal(headResponse.headers.get("accept-ranges"), "bytes");
		equal((await headResponse.arrayBuffer()).byteLength, 0);

		const etag = headResponse.headers.get("etag")!;
		const lastModified = headResponse.headers.get("last-modified")!;
		ok(etag);

		const notModified = await app.request("/upload-proj/files/assets/large-video.mp4", {
			headers: { "x-test-user-id": "user-1", "if-none-match": etag },
		});
		equal(notModified.status, 304);

		const partial = await app.request("/upload-proj/files/assets/large-video.mp4", {
			headers: {
				"x-test-user-id": "user-1",
				range: "bytes=10-19",
				"if-range": lastModified,
			},
		});
		equal(partial.status, 206);
		equal(partial.headers.get("content-range"), `bytes 10-19/${size}`);
		equal(partial.headers.get("content-length"), "10");
		deepEqual(
			Array.from(new Uint8Array(await partial.arrayBuffer())),
			[10, 11, 12, 13, 14, 15, 16, 17, 18, 19],
		);

		// Weak ETags must never satisfy If-Range (RFC 9110 §13.1.5): return full 200.
		const weakIfRange = await app.request("/upload-proj/files/assets/large-video.mp4", {
			method: "HEAD",
			headers: {
				"x-test-user-id": "user-1",
				range: "bytes=0-9",
				"if-range": etag,
			},
		});
		equal(weakIfRange.status, 200);
		equal(weakIfRange.headers.get("content-length"), String(size));

		const unsatisfiable = await app.request("/upload-proj/files/assets/large-video.mp4", {
			headers: { "x-test-user-id": "user-1", range: `bytes=${size}-${size + 10}` },
		});
		equal(unsatisfiable.status, 416);
		equal(unsatisfiable.headers.get("content-range"), `bytes */${size}`);
	});
});
