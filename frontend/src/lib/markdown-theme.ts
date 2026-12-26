import type * as Y from "yjs";

const frontmatterRegex = /^---\r?\n(?:[^]*?\r?\n)??---(?=[ \t]*(?:\r?\n|$))/;
const themeKey = "theme:";

/** Finds the text after `theme:` and the offset where the closing `---` starts. */
function findTheme(markdown: string) {
	const frontmatter = frontmatterRegex.exec(markdown);
	if (!frontmatter) {
		return null;
	}
	const end = frontmatter[0].length - 3;
	let lineStart = markdown.indexOf("\n") + 1;
	while (lineStart < end) {
		const lineFeed = markdown.indexOf("\n", lineStart);
		if (markdown.startsWith(themeKey, lineStart)) {
			const from = lineStart + themeKey.length;
			const to = markdown[lineFeed - 1] === "\r" ? lineFeed - 1 : lineFeed;
			return { end, value: { from, to } };
		}
		lineStart = lineFeed + 1;
	}
	return { end, value: null };
}

export function getMarkdownTheme(markdown: string): string | null {
	const value = findTheme(markdown)?.value;
	return value ? markdown.slice(value.from, value.to).trim() || null : null;
}

/** Edit only the theme so concurrent front matter and slide edits stay intact. */
export function applyThemeToYText(yText: Y.Text, theme: string): void {
	// oxlint-disable-next-line no-base-to-string
	const frontmatter = findTheme(yText.toString());

	yText.doc?.transact(() => {
		if (!frontmatter) {
			yText.insert(0, `---\nmarp: true\ntheme: ${theme}\n---\n\n`);
		} else if (!frontmatter.value) {
			yText.insert(frontmatter.end, `theme: ${theme}\n`);
		} else {
			const { from, to } = frontmatter.value;
			yText.delete(from, to - from);
			yText.insert(from, ` ${theme}`);
		}
	});
}
