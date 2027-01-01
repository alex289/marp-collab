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
 * Marpit's metadata regex `/^[*!\s]*@([\w-]+)\s+(.+)$/gim` is quadratic on `[*!\s]` runs spanning
 * many lines. Applied to all CSS, not just comments, in case our scan and PostCSS disagree. Safe:
 * such runs are blank lines, and a valid string cannot hold two unescaped line breaks in a row.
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
 * Reduces CSS comments to their `@key value` lines so Marpit's metadata regex stays fast on
 * untrusted theme CSS.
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

const diagramImage = /<image href="([^"]*)"/g;
const htmlReferences: Record<string, string> = {
	"&amp;": "&",
	"&lt;": "<",
	"&gt;": ">",
	"&quot;": '"',
	"&#39;": "'",
};

/** Marp plugin: gives images in Mermaid diagrams the same URLs as other slide images. */
export function installDiagramImageRewriter(
	md: MarkdownRenderer,
	rewrite: (src: string) => string,
) {
	const render = md.renderer.rules.marp_mermaid;
	if (render) {
		md.renderer.rules.marp_mermaid = (...args) =>
			render(...args).replace(diagramImage, (_match, href: string) => {
				const src = href.replace(/&(?:amp|lt|gt|quot|#39);/g, (name) => htmlReferences[name]!);
				return `<image href="${escapeHtml(rewrite(src))}"`;
			});
	}
}

/**
 * Shows code without highlighting if the highlighter fails, for example on a language named
 * `constructor`, which Marp's lookup finds on the object prototype. Call it after adding Shiki.
 */
export function guardHighlighter(marp: {
	highlighter(code: string, language: string, attributes: string): string;
}) {
	const highlight = marp.highlighter.bind(marp);
	marp.highlighter = (...args) => {
		try {
			return highlight(...args);
		} catch {
			return "";
		}
	};
}

/** Marp Core's math renderers. Their output bypasses markdown-it's HTML allowlist. */
const MATH_RENDER_RULES = ["marp_math_inline", "marp_math_block"];

/** Elements MathJax (SVG output) and KaTeX emit, compared in lower case. */
const MATH_ELEMENTS = new Set([
	"p",
	"span",
	"mjx-container",
	"mjx-break",
	"svg",
	"g",
	"path",
	"rect",
	"ellipse",
	"polygon",
	"line",
	"text",
	"title",
	"a",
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
		"size",
		"newline",
		"prebreak",
		"linebreak",
		"focusable",
		"aria-hidden",
		"aria-label",
		"is",
		"jax",
		"display",
		"justify",
		"overflow",
		"semantics",
		"xmlns",
		"xmlns:xlink",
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
		"cx",
		"cy",
		"rx",
		"ry",
		"d",
		"points",
		"transform",
		"fill",
		"stroke",
		"stroke-width",
		"stroke-dasharray",
		"stroke-linecap",
		"stroke-linejoin",
		"pointer-events",
		"font-size",
		"font-family",
		"font-weight",
		"font-style",
		"text-anchor",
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
/** Matched against the raw value, so character references cannot change the scheme. */
const safeLinkTarget = /^(?:#|https?:\/\/|mailto:)[^\s"'<>\\`]*$/i;
const quoteReference = /&(?:quot|apos|#0*3[49]|#x0*2[27]);?/i;

/** Text, or a tag with only double-quoted attribute values. Anything else rejects the output. */
const mathMarkup = /[^<]+|<(\/?)([A-Za-z][\w:-]*)((?:\s+[^\s"'<>/=]+\s*=\s*"[^"]*")*)\s*(\/?)>/y;
const markupAttribute = /\s+([^\s"'<>/=]+)\s*=\s*"([^"]*)"/g;

/**
 * Rebuilds rendered math from allowlisted elements and attributes, keeping links only to
 * fragments, http(s) and mailto. Returns `null` if anything else is present.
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
			// MathJax repeats the TeX source on every node, which nothing here reads.
			if (key.startsWith("data-latex")) {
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

/** Marp plugin: sanitizes every math render, falling back to the escaped TeX source if rejected. */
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
