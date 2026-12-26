import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { compile } from "tailwindcss";
import {
	compileSlideTailwind,
	extractClassCandidates,
	TAILWIND_INPUT_CSS,
	tailwindCompileOptions,
	type SlideTailwind,
} from "../../../shared/slide-tailwind.ts";

// The production bundle ships without node_modules, so the build copies Tailwind's
// theme next to the other assets (see rolldown.config.ts).
const themeCssPaths = ["assets/tailwind/theme.css", "node_modules/tailwindcss/theme.css"].map(
	(path) => resolve(process.cwd(), path),
);

let themeCssPromise: Promise<string> | undefined;

async function loadThemeCss(): Promise<string> {
	for (const candidate of themeCssPaths) {
		try {
			return await readFile(candidate, "utf8");
		} catch {
			// Try the next candidate path.
		}
	}
	themeCssPromise = undefined;
	throw new Error("Tailwind theme stylesheet not found");
}

function readThemeCss(): Promise<string> {
	themeCssPromise ??= loadThemeCss();
	return themeCssPromise;
}

const MAX_COMPILED_CACHE_ENTRIES = 64;
const MAX_COMPILED_CACHE_BYTES = 4 * 1024 * 1024; // 4 MiB total across cached CSS entries
const MAX_COMPILED_ENTRY_BYTES = 512 * 1024; // Skip caching unusually large single outputs

const compiledCssCache = new Map<string, { css: string; bytes: number }>();
let compiledCssCacheBytes = 0;

function candidateCacheKey(candidates: readonly string[]): string {
	const hash = createHash("sha256");
	for (const candidate of candidates) {
		hash.update(String(candidate.length));
		hash.update("\0");
		hash.update(candidate);
		hash.update("\0");
	}
	return hash.digest("hex");
}

function rememberCompiledCss(key: string, css: string): void {
	const bytes = Buffer.byteLength(css, "utf8");
	if (bytes > MAX_COMPILED_ENTRY_BYTES) {
		return;
	}
	const existing = compiledCssCache.get(key);
	if (existing) {
		compiledCssCacheBytes -= existing.bytes;
		compiledCssCache.delete(key);
	}
	while (
		compiledCssCache.size >= MAX_COMPILED_CACHE_ENTRIES ||
		(compiledCssCacheBytes + bytes > MAX_COMPILED_CACHE_BYTES && compiledCssCache.size > 0)
	) {
		const oldestKey = compiledCssCache.keys().next().value!;
		const oldest = compiledCssCache.get(oldestKey)!;
		compiledCssCache.delete(oldestKey);
		compiledCssCacheBytes -= oldest.bytes;
	}
	compiledCssCache.set(key, { css, bytes });
	compiledCssCacheBytes += bytes;
}

/**
 * Creates a fresh isolated compiler per call: Tailwind's compiler accumulates every class it
 * has seen, so callers must not share a compiler instance across different users' decks.
 */
export async function createSlideTailwind(): Promise<SlideTailwind> {
	return compileSlideTailwind(compile, await readThemeCss());
}

/**
 * Renders Tailwind CSS for `html`, hitting the deterministic candidate-set cache without
 * allocating a Tailwind compiler when the same utility set was already compiled.
 */
export async function renderSlideTailwindCss(html: string): Promise<string> {
	const candidates = extractClassCandidates(html);
	if (candidates.length === 0) {
		return "";
	}
	candidates.sort();
	const key = candidateCacheKey(candidates);
	const cached = compiledCssCache.get(key);
	if (cached !== undefined) {
		compiledCssCache.delete(key);
		compiledCssCache.set(key, cached);
		return cached.css;
	}
	const themeCss = await readThemeCss();
	const compiler = await compile(TAILWIND_INPUT_CSS, tailwindCompileOptions(themeCss));
	const css = compiler.build(candidates);
	rememberCompiledCss(key, css);
	return css;
}
