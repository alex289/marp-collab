import { createHash } from "node:crypto";
import { z } from "zod";
import { documentBelongsToProject, toDocumentName } from "../../../shared/collaboration.ts";
import { DEFAULT_DECK_FILE } from "../../../shared/project-templates.ts";
import { getCurrentDocumentContent } from "../collab/document-content.ts";
import { renderMarkdownForSlides } from "../collab/marp-render.ts";
import { GotenbergBusyError, withCoverRenderSlot } from "../helpers/gotenberg.ts";
import { logger } from "../helpers/logger.ts";
import {
	getDeckFiles,
	getProjectFileStats,
	isMarkdownFileId,
	readCoverCache,
	writeCoverCache,
} from "./storage.ts";

const MAX_COVERS = 64;
const MAX_IMAGE_BYTES = 512 * 1024;
const RETRY_DELAY_MS = 30_000;

const metadataSchema = z.object({
	version: z.literal(1),
	sources: z.string(),
	documents: z.record(z.string(), z.string()),
	assets: z.array(z.string()),
	assetKey: z.string(),
	slideKey: z.string(),
	etag: z.string(),
});

type Cover = { image: ArrayBuffer; etag: string };
type CachedCover = {
	sources: string;
	documents: Map<string, string>;
	assets: string[];
	assetKey: string;
	slideKey: string;
	cover: Cover;
};

const covers = new Map<string, CachedCover>();
const pending = new Map<string, Promise<Cover | undefined>>();
const retryAfter = new Map<string, number>();

function remember<T>(cache: Map<string, T>, projectId: string, value: T) {
	cache.delete(projectId);
	if (cache.size >= MAX_COVERS) {
		cache.delete(cache.keys().next().value!);
	}
	cache.set(projectId, value);
}

function imageTag(image: Uint8Array) {
	return '"' + createHash("sha256").update(image).digest("hex") + '"';
}

async function restoreCover(projectId: string, deckId: string): Promise<CachedCover | undefined> {
	try {
		const saved = await readCoverCache(projectId, MAX_IMAGE_BYTES);
		if (!saved) {
			return;
		}
		const { documents, etag, sources, assets, assetKey, slideKey } = metadataSchema.parse(
			JSON.parse(saved.metadata),
		);
		const hashes = new Map(Object.entries(documents));
		// A crash between the two atomic writes can leave metadata for an older JPEG.
		if (
			imageTag(saved.image) !== etag ||
			!hashes.has(toDocumentName(projectId, deckId)) ||
			[...hashes.keys()].some((name) => !documentBelongsToProject(name, projectId))
		) {
			return;
		}
		return {
			sources,
			documents: hashes,
			assets,
			assetKey,
			slideKey,
			cover: { image: new Uint8Array(saved.image).buffer, etag },
		};
	} catch (error) {
		logger.debug({ err: error, projectId }, "Could not restore cached cover");
		return;
	}
}

async function saveCover(projectId: string, cached: CachedCover) {
	remember(covers, projectId, cached);
	const { documents, cover, ...inputs } = cached;
	const metadata = JSON.stringify({
		version: 1,
		...inputs,
		documents: Object.fromEntries(documents),
		etag: cover.etag,
	});
	try {
		await writeCoverCache(projectId, metadata, new Uint8Array(cover.image));
	} catch (error) {
		logger.debug({ err: error, projectId }, "Could not persist cached cover");
	}
}

function fingerprint(content: string | undefined) {
	return content === undefined ? "missing" : createHash("sha256").update(content).digest("hex");
}

async function documentsUnchanged(documents: Map<string, string>) {
	for (const [name, hash] of documents) {
		if (fingerprint(await getCurrentDocumentContent(name)) !== hash) {
			return false;
		}
	}
	return true;
}

async function assetFingerprint(projectId: string, assets: string[]) {
	const hash = createHash("sha256");
	for (const id of assets) {
		const info = await getProjectFileStats(projectId, id);
		hash.update(JSON.stringify([id, info?.size, info?.mtimeMs, info?.ctimeMs]));
	}
	return hash.digest("hex");
}

async function loadCover(projectId: string): Promise<Cover | undefined> {
	const files = await getDeckFiles(projectId);
	const deck =
		files.find((file) => file.id === DEFAULT_DECK_FILE && file.type === "markdown") ??
		files.find((file) => file.type === "markdown" && isMarkdownFileId(file.id));
	if (!deck) {
		return;
	}
	const themes = files.filter(({ id }) => id.toLowerCase().endsWith(".css"));
	const sources = JSON.stringify([deck.id, ...themes.map(({ id }) => id)]);
	const cached = covers.get(projectId) ?? (await restoreCover(projectId, deck.id));
	if (
		cached?.sources === sources &&
		(await documentsUnchanged(cached.documents)) &&
		(await assetFingerprint(projectId, cached.assets)) === cached.assetKey
	) {
		remember(covers, projectId, cached);
		return cached.cover;
	}

	return withCoverRenderSlot(async (screenshot) => {
		// Track exactly the documents Marp reads, including missing includes and live edits.
		const documents = new Map<string, string>();
		const rendered = await renderMarkdownForSlides(projectId, deck.id, async (name) => {
			const content = await getCurrentDocumentContent(name);
			documents.set(name, fingerprint(content));
			return content;
		});
		const first = rendered?.slides[0];
		if (!rendered || !first) {
			return;
		}
		const assets = Array.from(rendered.assets)
			.filter(([, name]) => first.html.includes(name) || rendered.css.includes(name))
			.map(([id]) => id);
		const assetKey = await assetFingerprint(projectId, assets);
		const slideKey = createHash("sha256").update(first.html).update(rendered.css).digest("hex");
		const inputs = { sources, documents, assets, assetKey, slideKey };
		if (cached?.slideKey === slideKey && cached.assetKey === assetKey) {
			await saveCover(projectId, { ...inputs, cover: cached.cover });
			return cached.cover;
		}

		const scale = Math.min(1, 640 / first.width, 640 / first.height);
		const slide = {
			...first,
			width: Math.max(1, Math.round(first.width * scale)),
			height: Math.max(1, Math.round(first.height * scale)),
		};
		const response = await screenshot(projectId, slide, rendered.css, rendered.assets, {
			format: "jpeg",
		});
		if (!response.ok || response.headers.get("content-type")?.split(";")[0] !== "image/jpeg") {
			await response.body?.cancel();
			return;
		}
		const image = await response.arrayBuffer();
		if (!image.byteLength || image.byteLength > MAX_IMAGE_BYTES) {
			return;
		}
		const etag = imageTag(new Uint8Array(image));
		const cover = { image, etag };
		await saveCover(projectId, { ...inputs, cover });
		return cover;
	});
}

export async function getPresentationCover(projectId: string) {
	const existing = pending.get(projectId);
	if (existing) {
		return existing;
	}
	if ((retryAfter.get(projectId) ?? 0) > Date.now()) {
		return;
	}
	const request = loadCover(projectId);
	pending.set(projectId, request);
	try {
		const cover = await request;
		if (!cover) {
			remember(retryAfter, projectId, Date.now() + RETRY_DELAY_MS);
		}
		return cover;
	} catch (error) {
		if (!(error instanceof GotenbergBusyError)) {
			remember(retryAfter, projectId, Date.now() + RETRY_DELAY_MS);
		}
		throw error;
	} finally {
		pending.delete(projectId);
	}
}
