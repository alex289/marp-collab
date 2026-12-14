import { createHash } from "node:crypto";
import { DEFAULT_DECK_FILE } from "../../../shared/project-templates.ts";
import { getCurrentDocumentContent } from "../collab/document-content.ts";
import { renderMarkdownForSlides } from "../collab/marp-render.ts";
import { renderSlideScreenshotViaGotenberg } from "../helpers/gotenberg.ts";
import { getDeckFiles, getProjectFileStats } from "./storage.ts";

const covers = new Map<string, { key: string; image: ArrayBuffer }>();
const MAX_COVERS = 64;
const MAX_IMAGE_BYTES = 512 * 1024;

export async function getPresentationCover(projectId: string, userId: string) {
	const files = await getDeckFiles(projectId);
	const deck =
		files.find((file) => file.id === DEFAULT_DECK_FILE && file.type === "markdown") ??
		files.find((file) => file.type === "markdown");
	if (!deck) {
		return;
	}
	const rendered = await renderMarkdownForSlides(projectId, deck.id, getCurrentDocumentContent);
	const first = rendered?.slides[0];
	if (!rendered || !first) {
		return;
	}
	// Project timestamps don't track live edits or replacement assets.
	const hash = createHash("sha256").update(first.html).update(rendered.css);
	for (const [fileId, name] of rendered.assets) {
		if (!first.html.includes(name) && !rendered.css.includes(name)) {
			continue;
		}
		const info = await getProjectFileStats(projectId, fileId);
		hash.update(JSON.stringify([fileId, name, info?.size, info?.mtimeMs, info?.ctimeMs]));
	}
	const key = hash.digest("hex");
	const cached = covers.get(projectId);
	if (cached?.key === key) {
		return cached.image;
	}

	const scale = Math.min(1, 640 / first.width, 640 / first.height);
	const slide = {
		...first,
		width: Math.max(1, Math.round(first.width * scale)),
		height: Math.max(1, Math.round(first.height * scale)),
	};
	const response = await renderSlideScreenshotViaGotenberg(
		projectId,
		userId,
		slide,
		rendered.css,
		rendered.assets,
		{ format: "jpeg" },
	);
	if (!response.ok || response.headers.get("content-type")?.split(";")[0] !== "image/jpeg") {
		await response.body?.cancel();
		return;
	}
	const image = await response.arrayBuffer();
	if (!image.byteLength || image.byteLength > MAX_IMAGE_BYTES) {
		return;
	}
	covers.delete(projectId);
	if (covers.size >= MAX_COVERS) {
		covers.delete(covers.keys().next().value!);
	}
	covers.set(projectId, { key, image });
	return image;
}
