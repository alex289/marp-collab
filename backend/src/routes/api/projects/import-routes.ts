import { Hono } from "hono";
import z from "zod";
import { ProjectFolderNotFoundError } from "../../../db/models/project.ts";
import { logger } from "../../../helpers/logger.ts";
import { ImportValidationError } from "../../../projects/project-import.ts";
import { provisionProjectFromZip } from "../../../projects/project-provisioning.ts";
import { getRemainingUserStorage } from "../../../projects/storage-quota.ts";
import type { HonoVariables } from "../../../types.ts";
import { projectNameAndFolderInput } from "./project-folder-schema.ts";

const app = new Hono<{ Variables: HonoVariables }>();

const MAX_CONCURRENT_IMPORTS = 2;
const runningImports = new Set<string>();

/** At most two imports at a time, one per user. */
function beginImport(userId: string): (() => void) | null {
	if (runningImports.size >= MAX_CONCURRENT_IMPORTS || runningImports.has(userId)) {
		return null;
	}
	runningImports.add(userId);
	return () => runningImports.delete(userId);
}

app.post("/", async (c) => {
	const user = c.get("user");
	if (!user) {
		return c.json({ error: "Unauthorized" }, 401);
	}

	// Each import buffers its upload and can write up to a gigabyte. Take the slot before reading
	// the body so concurrent uploads are refused before they are held in memory.
	const release = beginImport(user.id);
	if (!release) {
		return c.json({ error: "Another import is running. Try again shortly." }, 429);
	}
	try {
		const body = await c.req.parseBody();
		const parseResult = projectNameAndFolderInput.safeParse(body);
		if (!parseResult.success) {
			return c.json({ error: z.prettifyError(parseResult.error) }, 400);
		}

		const uploadedFile = body.file;
		if (!(uploadedFile instanceof File)) {
			return c.json({ error: "No zip file provided" }, 400);
		}
		if (!uploadedFile.name.toLowerCase().endsWith(".zip")) {
			return c.json({ error: "File must be a .zip archive" }, 400);
		}

		const zipData = new Uint8Array(await uploadedFile.arrayBuffer());
		const projectId = await provisionProjectFromZip(
			{ ...parseResult.data, ownerId: user.id },
			zipData,
			await getRemainingUserStorage(user.id),
		);
		return c.json({ projectId });
	} catch (error) {
		if (error instanceof ProjectFolderNotFoundError) {
			return c.json({ error: error.message }, 404);
		}
		logger.warn({ err: error }, "Project import failed");
		// Other errors can carry file system paths; only validation messages are meant for users.
		return c.json(
			{
				error:
					error instanceof ImportValidationError
						? error.message
						: "The zip file could not be imported",
			},
			400,
		);
	} finally {
		release();
	}
});

export default app;
