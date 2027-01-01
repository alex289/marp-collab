import { Marp } from "@marp-team/marp-core";
import katexPlugin from "@marp-team/marp-core/plugins/katex";
import mathjaxPlugin from "@marp-team/marp-core/plugins/mathjax";
import mermaidPlugin from "@marp-team/marp-core/plugins/mermaid";
import type shikiPlugin from "@marp-team/marp-core/plugins/shiki";
import { MathJaxNewcmFont } from "@mathjax/mathjax-newcm-font/mjs/svg.js";
import { TeX } from "@mathjax/src/mjs/input/tex.js";
import { TagsFactory } from "@mathjax/src/mjs/input/tex/Tags.js";
import { mathjax } from "@mathjax/src/mjs/mathjax.js";
import { resolveProjectFilePath } from "./project-file-path.ts";
import { projectFilesUrl } from "./project-file-url.ts";
import {
	guardHighlighter,
	installDiagramImageRewriter,
	installMathSanitizer,
	MARP_IMAGE_RULE,
	prepareMarpTheme,
	rewriteMarpImages,
} from "../../../shared/marp-dialect.ts";
import { replaceCssUrls, splitUrlSuffix } from "../../../shared/css-urls.ts";
import { installMathGlyphs, resetMathGlyphs } from "../../../shared/mathjax-fonts.ts";
import { releaseMathTags } from "../../../shared/mathjax-tags.ts";
import { TAILWIND_DIRECTIVE, type SlideTailwind } from "../../../shared/slide-tailwind.ts";
import type { TailwindCatalog } from "../features/editor/completions.ts";
import type { SlideSource } from "./slide-blocks.ts";
import { readSlideContent, type SlideContent } from "./presenter-split.ts";
import { installSlideTransitions } from "./marp-transition.ts";

function assetQuery(version: number, token: string): string {
	const params = new URLSearchParams();
	if (version > 0) {
		params.set("v", String(version));
	}
	if (token) {
		params.set("token", token);
	}
	const query = params.toString();
	return query ? `?${query}` : "";
}

type SlideSourceToken = Parameters<typeof readSlideContent>[0][number] & {
	map: [number, number] | null;
	meta?: { marpitDirectives?: Record<string, unknown> } | null;
};

/** What a slide edit must leave unchanged for the slides it doesn't move. */
export type SlideChecks = {
	/** Deck-wide directives and Tailwind. */
	slideSettings: string;
	/** Each slide's resolved directives, including those it inherits. */
	slideDirectives: string[];
};

type SlideRender = ReturnType<Marp["render"]> &
	SlideChecks & { slideSource: SlideSource; slideContents: SlideContent[] };

/**
 * Parts of the renderer that are only downloaded for decks that use them. Every loaded add-on creates
 * a new object, including MathJax glyphs, which live in the font itself.
 */
type SlideAddons = {
	compileTailwind?: SlideTailwind;
	shikiPlugin?: typeof shikiPlugin;
};

let slideAddons: SlideAddons = {};
const slideAddonListeners = new Set<() => void>();
const slideAddonRequests = new Map<string, Promise<void>>();

async function loadSlideAddon(name: string, load: () => Promise<Partial<SlideAddons>>) {
	try {
		const loaded = await load();
		// Read the current add-ons only now, because others may have loaded in the meantime.
		slideAddons = { ...slideAddons, ...loaded };
	} catch {
		// Slides render without the add-on; the next render tries again.
		slideAddonRequests.delete(name);
		return;
	}
	for (const listener of slideAddonListeners) {
		listener();
	}
}

function requestSlideAddon(name: string, load: () => Promise<Partial<SlideAddons>>) {
	if (!slideAddonRequests.has(name)) {
		slideAddonRequests.set(name, loadSlideAddon(name, load));
	}
}

/** Notifies once an add-on is loaded, so renders made without it can redo. */
export const subscribeSlideAddons = (listener: () => void) => {
	slideAddonListeners.add(listener);
	return () => {
		slideAddonListeners.delete(listener);
	};
};

export const getSlideAddons = () => slideAddons;

function requestTailwind() {
	requestSlideAddon("tailwind", async () => {
		const { loadSlideTailwind } = await import("./slide-tailwind.ts");
		return { compileTailwind: await loadSlideTailwind() };
	});
}

function requestShiki() {
	requestSlideAddon("shiki", async () => ({
		shikiPlugin: (await import("@marp-team/marp-core/plugins/shiki")).default,
	}));
}

releaseMathTags(TeX, TagsFactory);

// MathJax asks for glyph files while it renders. Marp cannot wait for them, so the formula shows its
// TeX source until the file is loaded and the slides render again. The returned promise stays pending
// because settling it would only update the discarded font of this render.
mathjax.asyncLoad = (path: string) => {
	const name = path.slice(path.lastIndexOf("/") + 1).replace(/\.js$/, "");
	requestSlideAddon(`glyphs:${name}`, async () => {
		try {
			const { mathGlyphFiles } = await import("./math-glyphs.ts");
			await mathGlyphFiles[name]?.();
		} catch (error) {
			resetMathGlyphs(MathJaxNewcmFont, name);
			throw error;
		}
		installMathGlyphs(MathJaxNewcmFont, name);
		return {};
	});
	return new Promise(() => undefined);
};

export class SourceMappedMarp extends Marp {
	tailwindEnabled = false;
	private shikiEnabled = false;

	constructor(options?: ConstructorParameters<typeof Marp>[0]) {
		super(options);
		this.use(mathjaxPlugin()).use(katexPlugin()).use(mermaidPlugin());
	}

	/** Shiki's plugin replaces this method on the instance. */
	override highlighter(_code: string, language: string): string {
		if (language) {
			requestShiki();
		}
		return "";
	}

	enableShiki(plugin: typeof shikiPlugin) {
		if (!this.shikiEnabled) {
			this.shikiEnabled = true;
			this.use(plugin());
			guardHighlighter(this);
		}
	}

	renderWithSourceMap(markdown: string): SlideRender {
		const rendered = this.render(markdown);
		const slides: SlideSourceToken[][] = this.lastSlideTokens ?? [];
		const globals = this.lastGlobalDirectives ?? {};
		return {
			...rendered,
			slideSettings: JSON.stringify([
				Object.keys(globals)
					.sort()
					.map((key) => [key, globals[key]]),
				this.tailwindEnabled,
			]),
			slideDirectives: slides.map((slide) => {
				const directives =
					slide.find((token) => token.type === "marpit_slide_open")?.meta?.marpitDirectives ?? {};
				return JSON.stringify(
					Object.keys(directives)
						.sort()
						.map((key) => [key, directives[key]]),
				);
			}),
			slideContents: slides.map(readSlideContent),
			slideSource: {
				startLines: slides.map(
					(slide) => slide.find((token) => token.type === "marpit_slide_open")?.map?.[0] ?? 0,
				),
				frontMatterEnd: slides[0]?.find((token) => token.type === "front_matter")?.map?.[1] ?? 0,
			},
		};
	}
}

let tailwindCatalog: Promise<TailwindCatalog> | undefined;

async function importTailwindCatalog() {
	try {
		const { loadTailwindCatalog } = await import("./slide-tailwind.ts");
		return await loadTailwindCatalog();
	} catch (error) {
		// Let the next completion request try again.
		tailwindCatalog = undefined;
		throw error;
	}
}

export const loadTailwindCatalog = () => (tailwindCatalog ??= importTailwindCatalog());

function projectAssetUrl(projectId: string, fileId: string, src: string, query: string): string {
	if (/^(?:https?:\/\/|data:|\/\/|#)/i.test(src)) {
		return src;
	}
	const { path, fragment } = splitUrlSuffix(src);
	return `${projectFilesUrl(projectId)}/${resolveProjectFilePath(fileId, path)}${query}${fragment}`;
}

export function rewriteCssUrls(
	css: string,
	projectId: string,
	fileId: string,
	assetToken = "",
	assetVersion = 0,
): string {
	const query = assetQuery(assetVersion, assetToken);
	return replaceCssUrls(css, (src) => projectAssetUrl(projectId, fileId, src, query));
}

export function createMarpRenderer(projectId: string) {
	const unchangedUrl = (src: string) => src;
	let rewriteImageSrc = unchangedUrl;
	const marp = new SourceMappedMarp({
		html: {
			...Marp.html,
			img: {
				...(Marp.html.img as Record<string, boolean>),
				src: (value: string) => rewriteImageSrc(value),
			},
		},
	});
	marp.use((md) => {
		md.inline.ruler2.after(
			MARP_IMAGE_RULE,
			"rewrite_image_urls",
			rewriteMarpImages((src) => rewriteImageSrc(src)),
		);
	});
	marp.use(installDiagramImageRewriter, (src: string) => rewriteImageSrc(src));
	marp.use(installMathSanitizer);
	installSlideTransitions(marp);
	marp.customDirectives.global[TAILWIND_DIRECTIVE] = (value) => {
		marp.tailwindEnabled = value === "true";
		return {};
	};

	const builtinThemes = new Map(Array.from(marp.themeSet.themes(), (theme) => [theme.name, theme]));
	const customThemeNames = new Set<string>();
	const listThemeNames = () => Array.from(marp.themeSet.themes(), (theme) => theme.name);

	return {
		listThemeNames,
		setProjectThemes: (themes: Array<{ id: string; css: string }>) => {
			for (const name of customThemeNames) {
				marp.themeSet.delete(name);
				const builtin = builtinThemes.get(name);
				if (builtin) {
					marp.themeSet.addTheme(builtin);
				}
			}
			customThemeNames.clear();

			for (const { id, css } of themes) {
				try {
					const theme = marp.themeSet.add(prepareMarpTheme(id, css));
					customThemeNames.add(theme.name);
				} catch {
					// Skip CSS that Marpit cannot parse as a theme.
				}
			}
			return listThemeNames();
		},
		render(
			markdown: string,
			fileId: string | null,
			assetVersion: number,
			assetToken = "",
			{ compileTailwind, shikiPlugin }: SlideAddons = getSlideAddons(),
		) {
			const query = assetQuery(assetVersion, assetToken);
			rewriteImageSrc = (src) => projectAssetUrl(projectId, fileId ?? "", src, query);
			marp.tailwindEnabled = false;
			if (shikiPlugin) {
				marp.enableShiki(shikiPlugin);
			}
			try {
				const rendered = marp.renderWithSourceMap(markdown);
				if (!marp.tailwindEnabled) {
					return rendered;
				}
				if (!compileTailwind) {
					requestTailwind();
					return rendered;
				}
				const css = rewriteCssUrls(
					compileTailwind(rendered.html),
					projectId,
					fileId ?? "",
					assetToken,
					assetVersion,
				);
				return { ...rendered, css: `${rendered.css}\n${css}` };
			} finally {
				rewriteImageSrc = unchangedUrl;
			}
		},
		analyzeSlides: (markdown: string) => {
			marp.tailwindEnabled = false;
			const { slideSource, slideSettings, slideDirectives } = marp.renderWithSourceMap(markdown);
			return { slideSource, slideSettings, slideDirectives };
		},
	};
}

/** The preview and presentation show a fallback slide when Marp can't render the deck. */
export type SlideDisplay = SlideRender | Pick<SlideRender, "html" | "css" | "comments">;
