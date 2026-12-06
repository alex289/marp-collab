import { Hono } from "hono";
import z from "zod";
import { ProjectFolderNotFoundError } from "../../../db/models/project.ts";
import { logger } from "../../../helpers/logger.ts";
import { ImportValidationError } from "../../../projects/project-import.ts";
import { provisionProjectFromZip } from "../../../projects/project-provisioning.ts";
import type { HonoVariables } from "../../../types.ts";
import { projectNameAndFolderInput } from "./project-folder-schema.ts";

const app = new Hono<{ Variables: HonoVariables }>();

app.post("/", async (c) => {
	const user = c.get("user");
	if (!user) {
		return c.json({ error: "Unauthorized" }, 401);
	}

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

	try {
		const zipData = new Uint8Array(await uploadedFile.arrayBuffer());
		const projectId = await provisionProjectFromZip(
			{ ...parseResult.data, ownerId: user.id },
			zipData,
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
	}
});

export default app;
