type ImageToken = {
	type: string;
	attrGet(name: string): string | null;
	attrSet(name: string, value: string): void;
	meta?: { marpitImage?: { url: string } } | null;
};

export const MARP_IMAGE_RULE = "marpit_background_image";

export function rewriteMarpImages(rewrite: (src: string) => string) {
	return ({ tokens }: { tokens: ImageToken[] }) => {
		for (const token of tokens) {
			if (token.type !== "image") {
				continue;
			}
			const src = token.attrGet("src");
			if (src) {
				const url = rewrite(src);
				token.attrSet("src", url);
				if (token.meta?.marpitImage) {
					token.meta.marpitImage.url = url;
				}
			}
		}
	};
}

const metaLine = /^[*!\s]*@[\w-]/;
const themeMetaLine = /^[*!\s]*@theme\s+[\w-]/;
/** The line terminators of JavaScript's multiline `^`, with CRLF kept as one break. */
const lineBreak = /\r\n|[\n\r\u2028\u2029]/g;
const metaPrefixRun = /[*!\s]{3,}/g;

/**
 * Marpit reads theme metadata from comments with `/^[*!\s]*@([\w-]+)\s+(.+)$/gim`. On a run of
 * `*`, `!` and whitespace spanning many lines, it retries `[*!\s]*` from every line start in the
 * run, which is quadratic: a 64 KB comment took seconds. Keeping at most two line breaks per run
 * makes that linear wherever the run is, so this holds even if the comment scan below and PostCSS
 * disagree about what is a comment. Such runs are blank lines in CSS, where breaks are just
 * whitespace, and a valid string cannot contain two unescaped line breaks in a row.
 */
function limitLineBreakRuns(css: string): string {
	return css.replace(metaPrefixRun, (run) => {
		const breaks = run.match(lineBreak)?.length ?? 0;
		if (breaks <= 2) {
			return run;
		}
		let remaining = breaks;
		return run.replace(lineBreak, (match) => (--remaining < 2 ? match : " "));
	});
}

/** Index after the string starting at `start`, ending like PostCSS: at the matching unescaped quote. */
function skipString(css: string, start: number): number {
	const quote = css[start];
	let index = start + 1;
	while (index < css.length && css[index] !== quote) {
		index += css[index] === "\\" ? 2 : 1;
	}
	return index + 1;
}

/**
 * Keeps only the `@key value` lines of CSS comments, found with a linear scan, so Marpit's
 * metadata pattern (see `limitLineBreakRuns`) has little to look at. Theme CSS is untrusted and
 * parsed on the server and in every collaborator's browser.
 */
export function sanitizeThemeComments(css: string): { css: string; hasThemeName: boolean } {
	let output = "";
	let hasThemeName = false;
	let index = 0;
	let copiedUntil = 0;
	while (index < css.length) {
		const character = css[index];
		if (character === "\\") {
			index += 2;
			continue;
		}
		if (character === '"' || character === "'") {
			index = skipString(css, index);
			continue;
		}
		if (character === "/" && css[index + 1] === "*") {
			const end = css.indexOf("*/", index + 2);
			const bodyEnd = end === -1 ? css.length : end;
			const body = css.slice(index + 2, bodyEnd);
			const kept = body.split(lineBreak).filter((line) => metaLine.test(line));
			hasThemeName ||= kept.some((line) => themeMetaLine.test(line));
			const prefix = body.startsWith("!") ? "!" : "";
			output += `${css.slice(copiedUntil, index)}/*${prefix}${kept.length ? ` ${kept.join("\n")} ` : ""}*/`;
			index = end === -1 ? css.length : end + 2;
			copiedUntil = index;
			continue;
		}
		index++;
	}
	return { css: limitLineBreakRuns(output + css.slice(copiedUntil)), hasThemeName };
}

export function defaultMarpThemeName(fileId: string): string {
	const base = fileId.split("/").at(-1) ?? fileId;
	return (
		base
			.replace(/\.css$/i, "")
			.toLowerCase()
			.replace(/[^\w-]+/g, "-")
			.replace(/^-+|-+$/g, "") || "theme"
	);
}

export function prepareMarpTheme(fileId: string, css: string): string {
	const sanitized = sanitizeThemeComments(css);
	return sanitized.hasThemeName
		? sanitized.css
		: `/* @theme ${defaultMarpThemeName(fileId)} */\n${sanitized.css}`;
}

type MarkdownRenderer = {
	renderer: { rules: Record<string, ((...args: never[]) => string) | undefined> };
};

/** Marp Core's math renderers. MathJax turns `\href` into SVG links outside the HTML allowlist. */
const MATH_RENDER_RULES = ["marp_math_inline", "marp_math_block"];
const linkAttribute = /\s(?:xlink:)?href\s*=\s*("[^"]*"|'[^']*')/gi;
/** Checked on the raw value, so character references cannot spell a different scheme. */
const safeLinkTarget = /^["'](?:#|https?:\/\/|mailto:)/i;

/** Drops link targets other than fragments, http(s) and mailto from rendered math. */
export function sanitizeMathLinks(html: string): string {
	return html.replace(linkAttribute, (attribute, value: string) =>
		safeLinkTarget.test(value) ? attribute : "",
	);
}

/** A Marp plugin applying `sanitizeMathLinks` to every math render. */
export function installMathLinkSanitizer(md: MarkdownRenderer) {
	for (const name of MATH_RENDER_RULES) {
		const render = md.renderer.rules[name];
		if (render) {
			md.renderer.rules[name] = (...args) => sanitizeMathLinks(render(...args));
		}
	}
}
