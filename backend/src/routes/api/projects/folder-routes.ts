import { Hono } from "hono";
import z from "zod";
import {
	createProjectFolder,
	deleteProjectFolder,
	renameProjectFolder,
} from "../../../db/models/project-folder.ts";
import type { HonoVariables } from "../../../types.ts";
import { projectNameInput } from "./project-name-schema.ts";

const app = new Hono<{ Variables: HonoVariables }>();
const duplicateName = "A folder with this name already exists at this location";
const createFolderInput = projectNameInput.extend({ parentId: z.uuid().nullable().default(null) });

app.post("/", async (c) => {
	const user = c.get("user");
	if (!user) {
		return c.json({ error: "Unauthorized" }, 401);
	}

	const result = createFolderInput.safeParse(await c.req.json().catch(() => null));
	if (!result.success) {
		return c.json({ error: z.prettifyError(result.error) }, 400);
	}

	const created = createProjectFolder(user.id, result.data.name, result.data.parentId);
	if (created.status === "parent-not-found") {
		return c.json({ error: "Parent folder not found" }, 404);
	}
	if (created.status === "duplicate") {
		return c.json({ error: duplicateName }, 409);
	}
	return c.json({ folder: created.folder }, 201);
});

app.patch("/:folderId", async (c) => {
	const user = c.get("user");
	if (!user) {
		return c.json({ error: "Unauthorized" }, 401);
	}

	const result = projectNameInput.safeParse(await c.req.json().catch(() => null));
	if (!result.success) {
		return c.json({ error: z.prettifyError(result.error) }, 400);
	}

	const renameResult = renameProjectFolder(c.req.param("folderId"), user.id, result.data.name);
	if (renameResult === "not-found") {
		return c.json({ error: "Folder not found" }, 404);
	}
	if (renameResult === "duplicate") {
		return c.json({ error: duplicateName }, 409);
	}
	return c.json({ success: true });
});

app.delete("/:folderId", (c) => {
	const user = c.get("user");
	if (!user) {
		return c.json({ error: "Unauthorized" }, 401);
	}

	const result = deleteProjectFolder(c.req.param("folderId"), user.id);
	if (result === "not-found") {
		return c.json({ error: "Folder not found" }, 404);
	}
	if (result === "has-children") {
		return c.json({ error: "Delete this folder’s subfolders first" }, 409);
	}
	return c.json({ success: true });
});

export default app;
