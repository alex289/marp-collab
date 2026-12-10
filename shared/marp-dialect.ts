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

/** Marp Core's math renderers. Their output bypasses markdown-it's HTML allowlist. */
const MATH_RENDER_RULES = ["marp_math_inline", "marp_math_block"];

/** Elements MathJax (SVG output) and KaTeX emit, compared in lower case. */
const MATH_ELEMENTS = new Set([
	// Wrappers
	"p",
	"span",
	"mjx-container",
	// SVG
	"svg",
	"g",
	"path",
	"rect",
	"polygon",
	"line",
	"text",
	"title",
	"a",
	// MathML
	"math",
	"semantics",
	"annotation",
	"mrow",
	"mi",
	"mn",
	"mo",
	"ms",
	"mtext",
	"mspace",
	"msup",
	"msub",
	"msubsup",
	"mfrac",
	"msqrt",
	"mroot",
	"mover",
	"munder",
	"munderover",
	"mmultiscripts",
	"mprescripts",
	"none",
	"mstyle",
	"mpadded",
	"mphantom",
	"menclose",
	"merror",
	"mtable",
	"mtr",
	"mtd",
	"mlabeledtr",
]);

/** Attributes those elements carry, compared in lower case. Links are checked separately. */
const MATH_ATTRIBUTES = new Set(
	[
		"class",
		"id",
		"style",
		"title",
		"role",
		"focusable",
		"aria-hidden",
		"aria-label",
		"is",
		"jax",
		"display",
		"xmlns",
		"xmlns:xlink",
		// SVG
		"viewBox",
		"preserveAspectRatio",
		"width",
		"height",
		"x",
		"y",
		"x1",
		"y1",
		"x2",
		"y2",
		"d",
		"points",
		"transform",
		"fill",
		"stroke",
		"stroke-width",
		"stroke-dasharray",
		"pointer-events",
		"font-size",
		"font-family",
		"font-weight",
		"font-style",
		"text-anchor",
		// MathML
		"encoding",
		"mathvariant",
		"mathcolor",
		"mathbackground",
		"mathsize",
		"stretchy",
		"fence",
		"separator",
		"accent",
		"accentunder",
		"lspace",
		"rspace",
		"voffset",
		"depth",
		"minsize",
		"maxsize",
		"symmetric",
		"largeop",
		"movablelimits",
		"scriptlevel",
		"displaystyle",
		"notation",
		"linethickness",
		"rowalign",
		"rowspacing",
		"rowlines",
		"columnalign",
		"columnspacing",
		"columnlines",
		"frame",
		"framespacing",
		"equalrows",
		"equalcolumns",
		"side",
	].map((name) => name.toLowerCase()),
);
const dataAttribute = /^data-[a-z0-9-]+$/;
const linkAttributes = new Set(["href", "xlink:href"]);
/**
 * Checked on the raw value, so character references cannot spell a different scheme. Quotes,
 * angle brackets, whitespace and backslashes never appear in a well-formed target.
 */
const safeLinkTarget = /^(?:#|https?:\/\/|mailto:)[^\s"'<>\\`]*$/i;
const quoteReference = /&(?:quot|apos|#0*3[49]|#x0*2[27]);?/i;

/**
 * Text, or a tag whose attributes all have double-quoted values. Anything else (comments,
 * unquoted or single-quoted values, a stray `<`) stops the scan and rejects the output.
 */
const mathMarkup = /[^<]+|<(\/?)([A-Za-z][\w:-]*)((?:\s+[^\s"'<>/=]+\s*=\s*"[^"]*")*)\s*(\/?)>/y;
const markupAttribute = /\s+([^\s"'<>/=]+)\s*=\s*"([^"]*)"/g;

/**
 * Rebuilds rendered math from the elements and attributes MathJax and KaTeX legitimately emit,
 * keeping links only to fragments, http(s) and mailto. Returns `null` if the output contains
 * anything else, such as an attribute or element smuggled in through a TeX argument.
 */
export function sanitizeMathMarkup(html: string): string | null {
	let output = "";
	mathMarkup.lastIndex = 0;
	while (mathMarkup.lastIndex < html.length) {
		const match = mathMarkup.exec(html);
		if (!match) {
			return null;
		}
		const [text, closing, name, attributes = "", selfClosing] = match;
		if (name === undefined) {
			output += text;
			continue;
		}
		const element = name.toLowerCase();
		if (!MATH_ELEMENTS.has(element) || (closing && (attributes || selfClosing))) {
			return null;
		}
		let kept = "";
		for (const [, attribute, value] of attributes.matchAll(markupAttribute)) {
			const key = attribute!.toLowerCase();
			if (linkAttributes.has(key)) {
				if (element === "a" && safeLinkTarget.test(value!) && !quoteReference.test(value!)) {
					kept += ` ${attribute}="${value}"`;
				}
				continue;
			}
			if (!MATH_ATTRIBUTES.has(key) && !dataAttribute.test(key)) {
				return null;
			}
			kept += ` ${attribute}="${value}"`;
		}
		output += `<${closing}${name}${kept}${selfClosing ? "/" : ""}>`;
	}
	return output;
}

function escapeHtml(text: string): string {
	return text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}

type MathToken = { content?: string };

/**
 * A Marp plugin passing every math render through `sanitizeMathMarkup`. Output it rejects is
 * replaced by the escaped TeX source, so unexpected markup never reaches the slide.
 */
export function installMathSanitizer(md: MarkdownRenderer) {
	for (const name of MATH_RENDER_RULES) {
		const render = md.renderer.rules[name];
		if (render) {
			md.renderer.rules[name] = (...args) => {
				const sanitized = sanitizeMathMarkup(render(...args));
				if (sanitized !== null) {
					return sanitized;
				}
				const [tokens, index] = args as unknown as [MathToken[], number];
				return `<code class="marp-math-rejected">${escapeHtml(tokens[index]?.content ?? "")}</code>`;
			};
		}
	}
}
