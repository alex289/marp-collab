import { getPresentationCover } from "../../../projects/cover.ts";
import { createConcurrencyLimit } from "../../../helpers/concurrency-limit.ts";
import { getCurrentDocumentContent } from "../../../collab/document-content.ts";
import { Readable } from "node:stream";
import { Hono } from "hono";
import { stream } from "hono/streaming";
import { renderMarkdownForPdf } from "../../../collab/marp-render.ts";
import {
	GotenbergBusyError,
	RenderAssetsTooLargeError,
	renderPdfViaGotenberg,
} from "../../../helpers/gotenberg.ts";
import { logger } from "../../../helpers/logger.ts";
import { getProjectWithAccess } from "../../../projects/access-policy.ts";
import { createProjectZipStream, isMarkdownFileId } from "../../../projects/storage.ts";
import type { ProjectRouteVariables } from "../../../middleware/project-access-middleware.ts";

const app = new Hono<{ Variables: ProjectRouteVariables }>();

const acquireCoverRead = createConcurrencyLimit(24, 8);

function matchesEtag(ifNoneMatch: string | undefined, etag: string): boolean {
	if (!ifNoneMatch) {
		return false;
	}
	return ifNoneMatch.split(",").some((candidate) => {
		const trimmed = candidate.trim();
		return trimmed === "*" || trimmed === etag || trimmed === `W/${etag}`;
	});
}

app.get("/:projectId/cover", async (c) => {
	const user = c.get("user");
	if (!user) {
		return c.json({ error: "Unauthorized" }, 401);
	}
	c.header("Cache-Control", "private, no-store");
	const release = acquireCoverRead(user.id);
	if (!release) {
		return c.body(null, 429);
	}
	try {
		const cover = await getPresentationCover(c.req.param("projectId"));
		if (!cover) {
			return c.body(null, 204);
		}
		c.header("Cache-Control", "private, no-cache");
		c.header("ETag", cover.etag);
		if (matchesEtag(c.req.header("If-None-Match"), cover.etag)) {
			return c.body(null, 304);
		}
		c.header("Content-Type", "image/jpeg");
		c.header("Content-Length", String(cover.image.byteLength));
		return c.body(cover.image);
	} catch (error) {
		if (error instanceof GotenbergBusyError) {
			return c.body(null, 429);
		}
		logger.debug({ err: error }, "Presentation cover unavailable");
		return c.body(null, 204);
	} finally {
		release();
	}
});

app.get("/:projectId/export.zip", async (c) => {
	const user = c.get("user");
	if (!user) {
		return c.json({ error: "Unauthorized" }, 401);
	}

	const { projectId } = c.req.param();

	const project = c.get("project") ?? getProjectWithAccess(projectId, user.id)?.project;
	if (!project) {
		return c.json({ error: "Project not found or access denied" }, 403);
	}

	const zipStream = await createProjectZipStream(projectId);

	c.header("Content-Type", "application/zip");
	c.header(
		"Content-Disposition",
		`attachment; filename*=UTF-8''${encodeURIComponent(project.name + ".zip")}`,
	);
	c.header("Cache-Control", "no-store");

	return stream(c, async (s) => {
		s.onAbort(() => {
			zipStream.destroy();
		});
		await s.pipe(Readable.toWeb(zipStream) as ReadableStream);
	});
});

app.get("/:projectId/export/pdf/:fileId{.+}", async (c) => {
	const user = c.get("user");
	if (!user) {
		return c.json({ error: "Unauthorized" }, 401);
	}

	const projectId = c.req.param("projectId");
	const fileId = c.req.param("fileId");

	const project = c.get("project") ?? getProjectWithAccess(projectId, user.id)?.project;
	if (!project) {
		return c.json({ error: "Project not found or access denied" }, 403);
	}

	if (!isMarkdownFileId(fileId)) {
		return c.json({ error: "Only markdown files can be exported to PDF" }, 400);
	}

	const rendered = await renderMarkdownForPdf(projectId, fileId, getCurrentDocumentContent);
	if (!rendered) {
		return c.json({ error: "File not found" }, 404);
	}

	let gotenbergResponse: Response;
	try {
		gotenbergResponse = await renderPdfViaGotenberg(projectId, user.id, rendered);
	} catch (error) {
		if (error instanceof GotenbergBusyError) {
			return c.json({ error: error.message }, 429);
		}
		if (error instanceof RenderAssetsTooLargeError) {
			return c.json({ error: error.message }, 413);
		}
		logger.error(error, "Failed to reach Service for PDF export");
		return c.json({ error: "PDF export service is unavailable" }, 502);
	}

	if (!gotenbergResponse.ok || !gotenbergResponse.body) {
		logger.error(
			{ status: gotenbergResponse.status, body: await gotenbergResponse.text() },
			"PDF export failed",
		);
		return c.json({ error: "PDF export failed" }, 502);
	}

	const lastDot = fileId.lastIndexOf(".");
	const baseName = lastDot > -1 ? fileId.slice(0, lastDot) : fileId;

	c.header("Content-Type", "application/pdf");
	c.header(
		"Content-Disposition",
		`attachment; filename*=UTF-8''${encodeURIComponent(`${project.name} - ${baseName}.pdf`)}`,
	);
	c.header("Cache-Control", "no-store");

	// The pipe cancels the export when the client leaves; cancelling the locked body would throw.
	return stream(c, (s) => s.pipe(gotenbergResponse.body as ReadableStream));
});

export default app;
