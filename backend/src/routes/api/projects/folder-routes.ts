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
const duplicateName = "A folder with this name already exists";

app.post("/", async (c) => {
	const user = c.get("user");
	if (!user) {
		return c.json({ error: "Unauthorized" }, 401);
	}

	const result = projectNameInput.safeParse(await c.req.json().catch(() => null));
	if (!result.success) {
		return c.json({ error: z.prettifyError(result.error) }, 400);
	}

	const folder = createProjectFolder(user.id, result.data.name);
	if (!folder) {
		return c.json({ error: duplicateName }, 409);
	}
	return c.json({ folder }, 201);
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
	if (result.changes === 0) {
		return c.json({ error: "Folder not found" }, 404);
	}
	return c.json({ success: true });
});

export default app;
