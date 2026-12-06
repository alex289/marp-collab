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

/**
 * Keeps only the `@key value` lines of CSS comments, found with a linear scan.
 *
 * Marpit reads theme metadata from comments with `/^[*!\s]*@([\w-]+)\s+(.+)$/gim`, which is
 * quadratic on comments with many lines of `*`, `!` or whitespace: a 40 KB comment took seconds.
 * Theme CSS is untrusted and parsed on the server and in every collaborator's browser, so its
 * comments are reduced to metadata lines, which the pattern matches quickly.
 */
export function sanitizeThemeComments(css: string): { css: string; hasThemeName: boolean } {
	let output = "";
	let hasThemeName = false;
	let index = 0;
	let copiedUntil = 0;
	while (index < css.length) {
		const character = css[index];
		if (character === '"' || character === "'") {
			index++;
			while (index < css.length && css[index] !== character && css[index] !== "\n") {
				index += css[index] === "\\" ? 2 : 1;
			}
			index++;
			continue;
		}
		if (character === "/" && css[index + 1] === "*") {
			const end = css.indexOf("*/", index + 2);
			const bodyEnd = end === -1 ? css.length : end;
			const body = css.slice(index + 2, bodyEnd);
			const kept = body.split("\n").filter((line) => metaLine.test(line));
			hasThemeName ||= kept.some((line) => themeMetaLine.test(line));
			const prefix = body.startsWith("!") ? "!" : "";
			output += `${css.slice(copiedUntil, index)}/*${prefix}${kept.length ? ` ${kept.join("\n")} ` : ""}*/`;
			index = end === -1 ? css.length : end + 2;
			copiedUntil = index;
			continue;
		}
		index++;
	}
	return { css: output + css.slice(copiedUntil), hasThemeName };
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
