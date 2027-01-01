import { expandMarkdownIncludes } from "../../../shared/markdown-include.ts";
import { prepareMarpTheme } from "../../../shared/marp-dialect.ts";
import { replaceCssUrls, splitUrlSuffix } from "../../../shared/css-urls.ts";
import { createMarpWithImageRewriter } from "./marp-images.ts";
import { TAILWIND_DIRECTIVE } from "../../../shared/slide-tailwind.ts";
import { Marp } from "@marp-team/marp-core/full";
import { createHash } from "node:crypto";
import { posix } from "node:path";
import {
	getDeckFiles,
	getDocumentContent,
	isValidProjectFileLocation,
	type DeckFile,
} from "../projects/storage.ts";
import { toDocumentName } from "../../../shared/collaboration.ts";
import { renderSlideTailwindCss } from "./slide-tailwind.ts";

function resolvePosixPath(dir: string, src: string): string {
	return posix.normalize(posix.join(dir, src));
}

/** Browsers decode URL paths, so files must be looked up the same way. */
function decodeUrlPath(path: string): string {
	try {
		return decodeURIComponent(path);
	} catch {
		// A stray `%` belongs to the file name.
		return path;
	}
}

function dirOf(fileId: string): string {
	const dir = posix.dirname(fileId);
	return dir === "." ? "" : `${dir}/`;
}

// Substitute a transparent pixel for HTTP(S) URLs and absolute paths in PDF assets.
const INERT_ASSET_DATA_URI =
	"data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";

/**
 * Marp inserts one constant browser script (heading fitting and polyfills) into every
 * render. The PDF's Content-Security-Policy allows exactly that script by its hash.
 * Comparing renders with and without the script gives its length, so the element is
 * isolated without parsing HTML.
 */
function marpScriptContent(): string | undefined {
	const options = { inlineSVG: true, printable: true } as const;
	const withScript = new Marp(options).render("").html;
	const withoutScript = new Marp({ ...options, script: false }).render("").html;
	const start = withScript.indexOf("<script>");
	const element = withScript.slice(start, start + withScript.length - withoutScript.length);
	if (start === -1 || !element.endsWith("</script>")) {
		return undefined;
	}
	return element.slice("<script>".length, -"</script>".length);
}

const marpScript = marpScriptContent();
export const MARP_INLINE_SCRIPT = marpScript;
// If the script cannot be isolated, export PDFs with scripting disabled.
export const MARP_SCRIPT_CSP_SOURCE = marpScript
	? `'sha256-${createHash("sha256").update(marpScript).digest("base64")}'`
	: "'none'";

// Excluding `@` keeps a failed match from scanning into later at-rules. Keep whitespace out of
// the target and no two `\s*` runs adjacent, or long whitespace runs backtrack exponentially.
const importRuleRegex = /@import\s+(?:url\(\s*)?(['"]?)([^'");@\s]+)\1\s*(?:\)\s*)?;/gi;

function sanitizeThemeImports(css: string): string {
	return css.replace(importRuleRegex, (match, _quote: string, target: string) => {
		// Keep named theme imports and strip targets that look like URLs or paths.
		const looksLikeUrlOrPath =
			/:\/\//.test(target) ||
			target.startsWith("/") ||
			target.startsWith(".") ||
			/\.[a-z]+$/i.test(target);
		return looksLikeUrlOrPath ? "" : match;
	});
}

const frontmatterRegex = /^---\r?\n([\s\S]*?)\r?\n---/;

function stripQuotes(value: string): string {
	const first = value[0];
	const last = value[value.length - 1];
	if (value.length >= 2 && first === last && (first === '"' || first === "'")) {
		return value.slice(1, -1);
	}
	return value;
}

/** Reads a directive (e.g. `title:`, `author:`) from a Marp markdown frontmatter, if present. */
function getFrontmatterField(markdown: string, field: string): string | undefined {
	const frontmatter = frontmatterRegex.exec(markdown);
	if (!frontmatter) {
		return undefined;
	}
	const prefix = `${field}:`;
	const line = frontmatter[1]!.split(/\r?\n/).find((candidate) => candidate.startsWith(prefix));
	return stripQuotes(line?.slice(prefix.length).trim() ?? "") || undefined;
}

function basenameWithoutExt(fileId: string): string {
	const base = posix.basename(fileId);
	const dotIndex = base.lastIndexOf(".");
	return dotIndex > 0 ? base.slice(0, dotIndex) : base;
}

export type RenderedPdfInput = {
	html: string;
	css: string;
	assets: Map<string, string>;
	title: string;
	author: string | undefined;
	description: string | undefined;
	keywords: string[] | undefined;
};

export type RenderedSlide = {
	html: string;
	width: number;
	height: number;
};

type RenderedSlidesInput = {
	slides: RenderedSlide[];
	css: string;
	assets: Map<string, string>;
};

const DEFAULT_SLIDE_WIDTH = 1280;
const DEFAULT_SLIDE_HEIGHT = 720;
const MAX_SLIDE_DIMENSION = 1280;

function parseSlideDimensions(svgHtml: string): { width: number; height: number } {
	const match =
		/<svg\b[^>]*\bviewBox=["']\s*[-+\d.]+\s*[\s,]\s*[-+\d.]+\s*[\s,]\s*([\d.]+)\s*[\s,]\s*([\d.]+)\s*["']/i.exec(
			svgHtml,
		);
	let width = match ? Number.parseFloat(match[1]!) : DEFAULT_SLIDE_WIDTH;
	let height = match ? Number.parseFloat(match[2]!) : DEFAULT_SLIDE_HEIGHT;
	if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
		return { width: DEFAULT_SLIDE_WIDTH, height: DEFAULT_SLIDE_HEIGHT };
	}
	const maxSide = Math.max(width, height);
	if (maxSide > MAX_SLIDE_DIMENSION) {
		const scale = MAX_SLIDE_DIMENSION / maxSide;
		width *= scale;
		height *= scale;
	}
	return {
		width: Math.max(1, Math.round(width)),
		height: Math.max(1, Math.round(height)),
	};
}

async function prepareMarpRenderContext(
	projectId: string,
	markdownFileId: string,
	readDocument: typeof getDocumentContent,
	marpOptions: { inlineSVG: true; printable: true; script?: false },
	preloadedDeckFiles?: readonly DeckFile[],
) {
	const rawMarkdown = await readDocument(toDocumentName(projectId, markdownFileId));
	if (rawMarkdown === undefined) {
		return undefined;
	}

	const markdownDir = dirOf(markdownFileId);
	const markdown = await expandMarkdownIncludes(rawMarkdown, markdownFileId, (fileId) =>
		isValidProjectFileLocation(projectId, fileId)
			? readDocument(toDocumentName(projectId, fileId))
			: Promise.resolve(undefined),
	);

	if (markdown.includes("$")) {
		await import("./mathjax-fonts.ts");
	}

	const assets = new Map<string, string>();
	let assetCounter = 0;

	function toFlatName(fileId: string): string {
		let flat = assets.get(fileId);
		if (!flat) {
			// The name goes into HTML and CSS, so a decoded extension must not carry markup.
			const ext = /[^/](\.[a-z0-9]+)$/i.exec(fileId)?.[1] ?? "";
			flat = `asset${assetCounter++}${ext}`;
			assets.set(fileId, flat);
		}
		return flat;
	}

	function rewriteAssetRef(dir: string, src: string): string {
		if (/^(?:data:|#)/i.test(src)) {
			return src;
		}
		if (/^(?:https?:\/\/|\/)/i.test(src)) {
			return INERT_ASSET_DATA_URI;
		}
		const { path, fragment } = splitUrlSuffix(src);
		return `${toFlatName(resolvePosixPath(dir, decodeUrlPath(path)))}${fragment}`;
	}

	function rewriteCssUrls(css: string, dir: string): string {
		return replaceCssUrls(css, (src) => rewriteAssetRef(dir, src));
	}

	const marp = createMarpWithImageRewriter((src) => rewriteAssetRef(markdownDir, src), marpOptions);

	const deckFiles = preloadedDeckFiles ?? (await getDeckFiles(projectId));
	const cssFiles = deckFiles.filter((file) => file.id.toLowerCase().endsWith(".css"));
	const loadedCssFiles = await Promise.all(
		cssFiles.map(async (file) => ({
			file,
			css: await readDocument(toDocumentName(projectId, file.id)),
		})),
	);
	for (const { file, css } of loadedCssFiles) {
		if (css === undefined) {
			continue;
		}

		const rewrittenCss = rewriteCssUrls(sanitizeThemeImports(css), dirOf(file.id));

		try {
			marp.themeSet.add(prepareMarpTheme(file.id, rewrittenCss));
		} catch {
			// Skip CSS that Marpit cannot parse as a theme
		}
	}

	let tailwindEnabled = false;
	marp.customDirectives.global[TAILWIND_DIRECTIVE] = (value) => {
		tailwindEnabled = value === "true";
		return {};
	};

	return {
		markdown,
		markdownDir,
		assets,
		marp,
		isTailwindEnabled: () => tailwindEnabled,
		rewriteCssUrls,
	};
}

export async function renderMarkdownForPdf(
	projectId: string,
	markdownFileId: string,
	readDocument = getDocumentContent,
): Promise<RenderedPdfInput | undefined> {
	const context = await prepareMarpRenderContext(projectId, markdownFileId, readDocument, {
		inlineSVG: true,
		printable: true,
	});
	if (!context) {
		return undefined;
	}

	const { html, css: themeCss } = context.marp.render(context.markdown);
	let css = themeCss;
	if (context.isTailwindEnabled()) {
		// Arbitrary values such as bg-[url(...)] resolve project assets like theme CSS.
		// Remote URLs hidden in other syntax are blocked by the PDF's CSP (gotenberg.ts).
		const tailwindCss = await renderSlideTailwindCss(html);
		if (tailwindCss) {
			css += `\n${context.rewriteCssUrls(tailwindCss, context.markdownDir)}`;
		}
	}
	const title =
		getFrontmatterField(context.markdown, "title") ?? basenameWithoutExt(markdownFileId);
	const author = getFrontmatterField(context.markdown, "author");
	const description = getFrontmatterField(context.markdown, "description");
	const keywords = getFrontmatterField(context.markdown, "keywords")
		?.split(",")
		.map((keyword) => keyword.trim())
		.filter(Boolean);
	return { html, css, assets: context.assets, title, author, description, keywords };
}

export async function renderMarkdownForSlides(
	projectId: string,
	markdownFileId: string,
	readDocument = getDocumentContent,
	options?: { deckFiles?: readonly DeckFile[]; firstSlideOnly?: boolean },
): Promise<RenderedSlidesInput | undefined> {
	const context = await prepareMarpRenderContext(
		projectId,
		markdownFileId,
		readDocument,
		{
			inlineSVG: true,
			printable: true,
			script: false,
		},
		options?.deckFiles,
	);
	if (!context) {
		return undefined;
	}

	const { html: allSlideHtmls, css: themeCss } = context.marp.render(context.markdown, {
		htmlAsArray: true,
	});
	const slideHtmls = options?.firstSlideOnly ? allSlideHtmls.slice(0, 1) : allSlideHtmls;
	let css = themeCss;
	if (context.isTailwindEnabled()) {
		const tailwindCss = await renderSlideTailwindCss(slideHtmls.join("\n"));
		if (tailwindCss) {
			css += `\n${context.rewriteCssUrls(tailwindCss, context.markdownDir)}`;
		}
	}
	const slides = slideHtmls.map((html) => ({
		html,
		...parseSlideDimensions(html),
	}));
	return { slides, css, assets: context.assets };
}
