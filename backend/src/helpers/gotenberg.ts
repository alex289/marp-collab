import { getProjectFileSize, readProjectFile } from "../projects/storage.ts";
import {
	MARP_INLINE_SCRIPT,
	MARP_SCRIPT_CSP_SOURCE,
	type RenderedPdfInput,
	type RenderedSlide,
} from "../collab/marp-render.ts";
import { getMimeType } from "./file-allowlist.ts";

export const DEFAULT_GOTENBERG_URL = "http://gotenberg:3000";

function getGotenbergUrl(): string {
	return process.env.GOTENBERG_URL ?? DEFAULT_GOTENBERG_URL;
}

export type ScreenshotFormat = "png" | "jpeg" | "webp";

export const SCREENSHOT_MIME_TYPES: Record<ScreenshotFormat, string> = {
	png: "image/png",
	jpeg: "image/jpeg",
	webp: "image/webp",
};

const SCREENSHOT_TIMEOUT_MS = 30_000;
const PDF_TIMEOUT_MS = 120_000;
/** Assets are buffered in memory for the multipart request, so bound one render's total. */
const MAX_RENDER_ASSET_BYTES = 256 * 1024 * 1024;
/** Each render holds its assets in memory and keeps Chromium busy. */
export const MAX_CONCURRENT_GOTENBERG_RENDERS = 2;
let runningRenders = 0;
/** One slot per user, so a single user cannot hold every render slot. */
const usersRendering = new Set<string>();

export class GotenbergBusyError extends Error {
	constructor(message = "Too many exports are running. Try again shortly.") {
		super(message);
	}
}

export class RenderAssetsTooLargeError extends Error {
	constructor() {
		super(
			`The files used by this presentation exceed ${MAX_RENDER_ASSET_BYTES / 1024 / 1024} MiB in total and cannot be rendered.`,
		);
	}
}

async function withRenderSlot<T>(userId: string, run: () => Promise<T>): Promise<T> {
	if (usersRendering.has(userId)) {
		throw new GotenbergBusyError("Another of your exports is still running. Try again shortly.");
	}
	if (runningRenders >= MAX_CONCURRENT_GOTENBERG_RENDERS) {
		throw new GotenbergBusyError();
	}
	runningRenders++;
	usersRendering.add(userId);
	try {
		return await run();
	} finally {
		runningRenders--;
		usersRendering.delete(userId);
	}
}
/** Aborting a finished download does nothing, so this timer needs no clearing. */
const PDF_DOWNLOAD_TIMEOUT_MS = 15 * 60_000;
const SCREENSHOT_JPEG_QUALITY = "85";

/** Keeps theme CSS from ending the `<style>` element it is inlined into. CSS reads `\/` as `/`. */
function escapeInlineCss(css: string): string {
	return css.replace(/<\/(style)/gi, "<\\/$1");
}

function buildStages(rendered: RenderedPdfInput): string {
	const metadata: Record<string, string> = {
		op: "set-metadata",
		title: rendered.title,
		creator: "Marp Collab",
	};
	if (rendered.author) {
		metadata.author = rendered.author;
	}
	if (rendered.description) {
		metadata.subject = rendered.description;
	}
	if (rendered.keywords?.length) {
		metadata.keywords = rendered.keywords.join(", ");
	}
	return JSON.stringify([metadata]);
}

/**
 * User-authored CSS can fetch resources even after URL rewriting. Limit PDF rendering to
 * local assets, Marp's emoji images and the font CDNs used by Marp themes and KaTeX.
 */
export const PDF_CONTENT_SECURITY_POLICY = [
	"default-src 'none'",
	`script-src ${MARP_SCRIPT_CSP_SOURCE}`,
	"style-src 'unsafe-inline' https://fonts.bunny.net",
	"font-src file: data: https://fonts.bunny.net https://cdn.jsdelivr.net",
	"img-src file: data: https://cdn.jsdelivr.net/gh/jdecked/",
	"media-src file: data:",
].join("; ");

function buildIndexHtml(rendered: RenderedPdfInput): string {
	return `<!doctype html>
<html>
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="${PDF_CONTENT_SECURITY_POLICY}" />
<style>${escapeInlineCss(rendered.css)}</style>
</head>
<body>${rendered.html}</body>
</html>`;
}

function buildSlideScreenshotHtml(slide: RenderedSlide, css: string): string {
	const scriptTag = MARP_INLINE_SCRIPT ? `<script>${MARP_INLINE_SCRIPT}</script>` : "";
	return `<!doctype html>
<html>
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="${PDF_CONTENT_SECURITY_POLICY}" />
<style>${escapeInlineCss(css)}</style>
<style>
html, body { margin: 0 !important; padding: 0 !important; width: 100% !important; height: 100% !important; overflow: hidden !important; }
div.marpit { width: 100% !important; height: 100% !important; }
div.marpit > svg[data-marpit-svg] { display: block !important; width: 100% !important; height: 100% !important; }
</style>
</head>
<body><div class="marpit">${slide.html}</div>${scriptTag}</body>
</html>`;
}

async function appendProjectAssets(
	form: FormData,
	projectId: string,
	assets: Map<string, string>,
	filter?: (flatName: string) => boolean,
): Promise<void> {
	let totalBytes = 0;
	for (const [fileId, flatName] of assets) {
		if (filter && !filter(flatName)) {
			continue;
		}
		try {
			// The file can change after the stat, so the total below counts the bytes actually read.
			const size = await getProjectFileSize(projectId, fileId);
			if (size === undefined) {
				continue;
			}
			if (totalBytes + size > MAX_RENDER_ASSET_BYTES) {
				throw new RenderAssetsTooLargeError();
			}
			const bytes = await readProjectFile(projectId, fileId);
			if (!bytes) {
				continue;
			}
			totalBytes += bytes.byteLength;
			if (totalBytes > MAX_RENDER_ASSET_BYTES) {
				throw new RenderAssetsTooLargeError();
			}
			form.append("files", new Blob([bytes], { type: getMimeType(fileId) }), flatName);
		} catch (error) {
			if (error instanceof RenderAssetsTooLargeError) {
				throw error;
			}
			// A missing or unreadable asset should not abort the render.
		}
	}
}

/** Gotenberg resolves the deck's assets by their flat filenames alongside index.html. */
export function renderPdfViaGotenberg(
	projectId: string,
	userId: string,
	rendered: RenderedPdfInput,
): Promise<Response> {
	return withRenderSlot(userId, () => requestPdf(projectId, rendered));
}

async function requestPdf(projectId: string, rendered: RenderedPdfInput): Promise<Response> {
	const form = new FormData();
	form.append("files", new Blob([buildIndexHtml(rendered)], { type: "text/html" }), "index.html");
	await appendProjectAssets(form, projectId, rendered.assets);

	form.append("printBackground", "true");
	form.append("preferCssPageSize", "true");
	form.append("emulatedMediaType", "print");
	form.append("waitDelay", "2s");
	form.append("nativeBookmarks", "true");
	form.append("stages", buildStages(rendered));

	// The render slot is freed once headers arrive, so the body download gets its own, longer bound
	// to keep slow readers from holding Gotenberg responses open.
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), PDF_TIMEOUT_MS);
	try {
		return await fetch(`${getGotenbergUrl()}/forms/chromium/convert/html`, {
			method: "POST",
			body: form,
			signal: controller.signal,
		});
	} finally {
		clearTimeout(timer);
		setTimeout(() => controller.abort(), PDF_DOWNLOAD_TIMEOUT_MS).unref();
	}
}

/** Captures a single rendered slide as an image using Gotenberg's Chromium screenshot route. */
export function renderSlideScreenshotViaGotenberg(
	projectId: string,
	userId: string,
	slide: RenderedSlide,
	css: string,
	assets: Map<string, string>,
	options?: { format?: ScreenshotFormat },
): Promise<Response> {
	return withRenderSlot(userId, () =>
		requestSlideScreenshot(projectId, slide, css, assets, options),
	);
}

// Background covers may only start on an idle renderer. Keep an export slot free
// and never consume the user's individual export allowance.
export async function withCoverRenderSlot<T>(
	run: (screenshot: typeof requestSlideScreenshot) => Promise<T>,
): Promise<T> {
	if (runningRenders > 0) {
		throw new GotenbergBusyError();
	}
	runningRenders++;
	try {
		return await run(requestSlideScreenshot);
	} finally {
		runningRenders--;
	}
}

async function requestSlideScreenshot(
	projectId: string,
	slide: RenderedSlide,
	css: string,
	assets: Map<string, string>,
	options?: { format?: ScreenshotFormat },
): Promise<Response> {
	const format = options?.format ?? "png";
	const form = new FormData();
	form.append(
		"files",
		new Blob([buildSlideScreenshotHtml(slide, css)], { type: "text/html" }),
		"index.html",
	);
	await appendProjectAssets(
		form,
		projectId,
		assets,
		(flatName) => slide.html.includes(flatName) || css.includes(flatName),
	);

	form.append("width", String(slide.width));
	form.append("height", String(slide.height));
	form.append("clip", "true");
	form.append("format", format);
	if (format === "jpeg") {
		form.append("quality", SCREENSHOT_JPEG_QUALITY);
	}
	form.append("optimizeForSpeed", "true");
	form.append("emulatedMediaType", "screen");
	form.append("waitDelay", "1s");

	return fetch(`${getGotenbergUrl()}/forms/chromium/screenshot/html`, {
		method: "POST",
		body: form,
		signal: AbortSignal.timeout(SCREENSHOT_TIMEOUT_MS),
	});
}
