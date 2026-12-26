import { extname } from "node:path";
import { Readable } from "node:stream";
import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { withProjectContentMutation } from "../../../projects/project-operations.ts";
import { stream } from "hono/streaming";
import z from "zod";
import { ASSET_TOKEN_TTL_SECONDS, signAssetToken } from "../../../helpers/asset-token.ts";
import {
	getMimeType,
	isAllowedUpload,
	isEditableExtension,
} from "../../../helpers/file-allowlist.ts";
import {
	createEditableProjectFile,
	createProjectFolder,
	deleteProjectContentFile,
	deleteProjectContentFolder,
	listProjectContent,
	moveProjectContentFile,
	renameProjectContentFile,
	renameProjectContentFolder,
	saveBinaryProjectFile,
	saveEditableProjectFile,
} from "../../../projects/project-content.ts";
import {
	createBoundedProjectFileStream,
	isMarkdownFileId,
	isValidProjectFileLocation,
	openProjectFileHandle,
} from "../../../projects/storage.ts";
import {
	MAX_EDITABLE_FILE_BYTES,
	MAX_PROJECT_FILE_BYTES,
} from "../../../projects/content-limits.ts";
import { writeWithinProjectLimits } from "../../../projects/storage-quota.ts";
import { createConcurrencyLimit } from "../../../helpers/concurrency-limit.ts";
import { toDocumentName } from "../../../../../shared/collaboration.ts";
import { getCurrentDocumentContent } from "../../../collab/document-content.ts";
import {
	requireProjectWriteAccess,
	type ProjectRouteVariables,
} from "../../../middleware/project-access-middleware.ts";
import {
	createFileSchema,
	createFolderSchema,
	moveFileSchema,
	renameEntrySchema,
	uploadDestinationSchema,
} from "./content-schemas.ts";

const app = new Hono<{ Variables: ProjectRouteVariables }>();
const requireContentWrite = createMiddleware<{ Variables: ProjectRouteVariables }>((c, next) =>
	requireProjectWriteAccess(c, () => withProjectContentMutation(c.req.param("projectId")!, next)),
);

// Uploads are buffered in memory while parsed, so take a slot before reading the body.
const beginUpload = createConcurrencyLimit(4, 2);
const limitUploads = createMiddleware<{ Variables: ProjectRouteVariables }>(async (c, next) => {
	const user = c.get("user");
	if (!user) {
		return next();
	}
	const release = beginUpload(user.id);
	if (!release) {
		return c.json({ error: "Too many uploads at once. Try again shortly." }, 429);
	}
	try {
		await next();
	} finally {
		release();
	}
});

function isNameTaken(error: unknown): boolean {
	return (
		error instanceof Error &&
		"code" in error &&
		["EEXIST", "EISDIR", "ENOTDIR"].includes(String(error.code))
	);
}

const NAME_TAKEN = { error: "A file or folder with this name already exists" };

function parseByteRange(
	header: string,
	size: number,
): { start: number; end: number } | "unsatisfiable" | null {
	const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
	if (!match) {
		return null;
	}
	const [, rawStart, rawEnd] = match;
	if (!rawStart && !rawEnd) {
		return null;
	}
	if (size === 0) {
		return "unsatisfiable";
	}
	let start: number;
	let end: number;
	if (!rawStart) {
		const suffixLength = Number(rawEnd);
		if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) {
			return "unsatisfiable";
		}
		start = Math.max(0, size - suffixLength);
		end = size - 1;
	} else {
		start = Number(rawStart);
		end = rawEnd ? Number(rawEnd) : size - 1;
		if (
			!Number.isSafeInteger(start) ||
			!Number.isSafeInteger(end) ||
			start >= size ||
			start > end
		) {
			return "unsatisfiable";
		}
		end = Math.min(end, size - 1);
	}
	return { start, end };
}
function isFresh(ifNoneMatch: string | undefined, etag: string): boolean {
	if (!ifNoneMatch) {
		return false;
	}

	return ifNoneMatch
		.split(",")
		.some((candidate) => candidate.trim() === etag || candidate.trim() === "*");
}

function isIfRangeSatisfied(ifRange: string | undefined, mtimeSeconds: number): boolean {
	if (!ifRange) {
		return true;
	}
	const trimmed = ifRange.trim();
	// RFC 9110 §13.1.5: weak ETags never match If-Range, and our file ETags are weak.
	if (trimmed.startsWith('"') || trimmed.startsWith("W/")) {
		return false;
	}
	const parsed = Date.parse(trimmed);
	return Number.isFinite(parsed) && Math.floor(parsed / 1000) === mtimeSeconds;
}
function isNotModifiedSince(ifModifiedSince: string | undefined, mtimeSeconds: number): boolean {
	if (!ifModifiedSince) {
		return false;
	}
	const parsed = Date.parse(ifModifiedSince);
	return Number.isFinite(parsed) && Math.floor(parsed / 1000) >= mtimeSeconds;
}

app.get("/:projectId/files", async (c) => {
	const { projectId } = c.req.param();
	return c.json({ files: await listProjectContent(projectId) });
});

app.get("/:projectId/asset-token", (c) => {
	const { projectId } = c.req.param();
	return c.json({
		token: signAssetToken(projectId, c.get("user")!.id),
		expiresIn: ASSET_TOKEN_TTL_SECONDS,
	});
});

app.post("/:projectId/files", requireContentWrite, async (c) => {
	const { projectId } = c.req.param();

	const body = await c.req.json();
	const parseResult = createFileSchema.safeParse(body);
	if (!parseResult.success) {
		return c.json({ error: z.prettifyError(parseResult.error) }, 400);
	}

	const { name } = parseResult.data;
	if (!isValidProjectFileLocation(projectId, name)) {
		return c.json({ error: "Invalid file name" }, 400);
	}

	try {
		const file = await writeWithinProjectLimits(projectId, name, 0, () =>
			createEditableProjectFile(projectId, name),
		);
		return c.json({ file });
	} catch (error) {
		if (isNameTaken(error)) {
			return c.json(NAME_TAKEN, 409);
		}
		throw error;
	}
});

app.post("/:projectId/folders", requireContentWrite, async (c) => {
	const { projectId } = c.req.param();

	const body = await c.req.json();
	const parseResult = createFolderSchema.safeParse(body);
	if (!parseResult.success) {
		return c.json({ error: z.prettifyError(parseResult.error) }, 400);
	}

	const { name } = parseResult.data;
	if (!isValidProjectFileLocation(projectId, name)) {
		return c.json({ error: "Invalid folder name" }, 400);
	}

	try {
		// Folders are not files, but each one costs an inode; count it against the same limit.
		await writeWithinProjectLimits(projectId, `${name}/`, 0, () =>
			createProjectFolder(projectId, name),
		);
	} catch (error) {
		if (isNameTaken(error)) {
			return c.json(NAME_TAKEN, 409);
		}
		throw error;
	}

	return c.json({ success: true });
});

app.post("/:projectId/files/upload", limitUploads, requireContentWrite, async (c) => {
	const { projectId } = c.req.param();

	const body = await c.req.parseBody();
	const uploadedFile = body["file"];
	if (!(uploadedFile instanceof File)) {
		return c.json({ error: "No file provided" }, 400);
	}

	const isEditable = isEditableExtension(uploadedFile.name);
	if (!isAllowedUpload(uploadedFile.name, uploadedFile.type)) {
		return c.json(
			{
				error:
					"File type not allowed. Only images, videos, CSS, Markdown, and font files are permitted.",
			},
			400,
		);
	}

	const ext = extname(uploadedFile.name).toLowerCase();
	const sanitized =
		uploadedFile.name
			.slice(0, uploadedFile.name.length - ext.length)
			.toLowerCase()
			.replace(/\s+/g, "-")
			.replace(/[^a-z0-9._-]/g, "")
			.slice(0, 200) + ext;

	if (!sanitized || sanitized === ext) {
		return c.json({ error: "Invalid file name" }, 400);
	}

	const destination =
		typeof body["destination"] === "string"
			? body["destination"]
					.trim()
					.replace(/\\/g, "/")
					.replace(/^\/+|\/+$/g, "")
			: "";
	const destinationParseResult = uploadDestinationSchema.safeParse(destination);
	if (!destinationParseResult.success) {
		return c.json({ error: "Invalid upload destination" }, 400);
	}

	const folder = destinationParseResult.data;
	const fileId = folder ? `${folder}/${sanitized}` : sanitized;
	if (!isValidProjectFileLocation(projectId, fileId)) {
		return c.json({ error: "Invalid upload destination" }, 400);
	}

	// Editable files become in-memory collaborative documents, so they get a much smaller cap.
	const maxFileBytes = isEditable ? MAX_EDITABLE_FILE_BYTES : MAX_PROJECT_FILE_BYTES;
	if (uploadedFile.size > maxFileBytes) {
		return c.json(
			{ error: `File is too large (limit: ${Math.floor(maxFileBytes / 1024 / 1024)} MB)` },
			413,
		);
	}
	const file = await writeWithinProjectLimits(projectId, fileId, uploadedFile.size, async () =>
		isEditable
			? saveEditableProjectFile(projectId, fileId, await uploadedFile.text())
			: saveBinaryProjectFile(projectId, fileId, new Uint8Array(await uploadedFile.arrayBuffer())),
	);
	return c.json({ file });
});

app.get("/:projectId/files/:fileId{.+}", async (c) => {
	const { projectId } = c.req.param();

	const fileId = c.req.param("fileId");

	if (isMarkdownFileId(fileId)) {
		if (!isValidProjectFileLocation(projectId, fileId)) {
			return c.json({ error: "Invalid file path" }, 400);
		}
		c.header("Cache-Control", "no-store");
		// Includes and previews must see edits that have yet to be flushed to disk.
		const documentName = toDocumentName(projectId, fileId);
		const content = await getCurrentDocumentContent(documentName);
		if (content === undefined) {
			return c.json({ error: "File not found" }, 404);
		}
		return c.text(content);
	}

	const file = await openProjectFileHandle(projectId, fileId);
	if (!file) {
		return c.json({ error: "File not found" }, 404);
	}

	const mtimeSeconds = Math.floor(file.mtimeMs / 1000);
	const etag = `W/"${file.size.toString(16)}-${Math.floor(file.mtimeMs).toString(16)}"`;

	c.header("Content-Type", getMimeType(fileId));
	c.header("Content-Disposition", "attachment");
	c.header("ETag", etag);
	c.header("Last-Modified", new Date(mtimeSeconds * 1000).toUTCString());
	c.header("Accept-Ranges", "bytes");
	// Rendered URLs get a new version when the file list changes. Caching each version
	// avoids downloads when an iframe rebuilds. Unversioned URLs revalidate via ETag.
	c.header("Cache-Control", c.req.query("v") ? "private, max-age=300" : "no-cache");
	// Sandboxed preview and presentation iframes have an opaque origin. Project auth
	// or a signed asset token gates the request before we relax CORP.
	c.header("Cross-Origin-Resource-Policy", "cross-origin");
	// Font requests use CORS, so opaque-origin iframes need this header as well.
	c.header("Access-Control-Allow-Origin", "*");

	const ifNoneMatch = c.req.header("if-none-match");
	if (
		isFresh(ifNoneMatch, etag) ||
		(!ifNoneMatch && isNotModifiedSince(c.req.header("if-modified-since"), mtimeSeconds))
	) {
		await file.handle.close();
		return c.body(null, 304);
	}

	const rangeHeader = c.req.header("range");
	const honorRange =
		Boolean(rangeHeader) && isIfRangeSatisfied(c.req.header("if-range"), mtimeSeconds);
	const range = honorRange && rangeHeader ? parseByteRange(rangeHeader, file.size) : null;
	if (range === "unsatisfiable") {
		await file.handle.close();
		c.header("Content-Range", `bytes */${file.size}`);
		return c.body(null, 416);
	}

	if (file.size === 0) {
		await file.handle.close();
		c.header("Content-Length", "0");
		return c.body(null, 200);
	}

	if (range) {
		c.status(206);
		c.header("Content-Range", `bytes ${range.start}-${range.end}/${file.size}`);
		c.header("Content-Length", String(range.end - range.start + 1));
	} else {
		c.header("Content-Length", String(file.size));
	}

	// Hono runs HEAD through GET and discards the body stream, so close the handle here.
	if (c.req.method === "HEAD") {
		await file.handle.close();
		return c.body(null);
	}

	const readStream = createBoundedProjectFileStream(file, range ?? undefined);
	return stream(c, async (s) => {
		s.onAbort(() => {
			readStream.destroy();
		});
		try {
			await s.pipe(Readable.toWeb(readStream) as ReadableStream);
		} finally {
			if (!readStream.destroyed) {
				readStream.destroy();
			}
		}
	});
});

app.patch("/:projectId/files/rename/:fileId{.+}", requireContentWrite, async (c) => {
	const { projectId } = c.req.param();

	const fileId = c.req.param("fileId");
	const body = await c.req.json();
	const parseResult = renameEntrySchema.safeParse(body);
	if (!parseResult.success) {
		return c.json({ error: z.prettifyError(parseResult.error) }, 400);
	}

	const result = await renameProjectContentFile(projectId, fileId, parseResult.data.name);
	if (!result.ok) {
		return c.json({ error: "File not found, invalid name, or destination already exists" }, 404);
	}

	return c.json({ newFileId: result.id });
});

app.patch("/:projectId/files/:fileId{.+}", requireContentWrite, async (c) => {
	const { projectId } = c.req.param();

	const fileId = c.req.param("fileId");
	const body = await c.req.json();
	const parseResult = moveFileSchema.safeParse(body);
	if (!parseResult.success) {
		return c.json({ error: z.prettifyError(parseResult.error) }, 400);
	}

	const { destination } = parseResult.data;
	const result = await moveProjectContentFile(projectId, fileId, destination);
	if (!result.ok) {
		return c.json({ error: "File not found or invalid destination" }, 404);
	}

	return c.json({ newFileId: result.id });
});

app.patch("/:projectId/folders/:folderPath{.+}/rename", requireContentWrite, async (c) => {
	const { projectId } = c.req.param();

	const folderPath = c.req.param("folderPath");
	const body = await c.req.json();
	const parseResult = renameEntrySchema.safeParse(body);
	if (!parseResult.success) {
		return c.json({ error: z.prettifyError(parseResult.error) }, 400);
	}

	const result = await renameProjectContentFolder(projectId, folderPath, parseResult.data.name);
	if (!result.ok) {
		return c.json({ error: "Folder not found, invalid name, or destination already exists" }, 404);
	}

	return c.json({ newFolderPath: result.id });
});

app.delete("/:projectId/folders/:folderPath{.+}", requireContentWrite, async (c) => {
	const { projectId } = c.req.param();

	const folderPath = c.req.param("folderPath");
	const result = await deleteProjectContentFolder(projectId, folderPath);
	if (!result.ok) {
		return c.json({ error: "Folder not found" }, 404);
	}

	return c.json({ success: true });
});

app.delete("/:projectId/files/:fileId{.+}", requireContentWrite, async (c) => {
	const { projectId } = c.req.param();

	const fileId = c.req.param("fileId");
	const result = await deleteProjectContentFile(projectId, fileId);
	if (!result.ok) {
		return c.json({ error: "File not found" }, 404);
	}

	return c.json({ success: true });
});

export default app;
