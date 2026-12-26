const MAX_DEPTH = 10;
const MAX_INCLUDES = 100;
const MAX_CHARACTERS = 1_000_000;
const markerStart = /^ {0,3}<!--\s*@include:/;
const frontmatter = /^\uFEFF?---\r?\n(?:[^\r\n]*\r?\n)*?(?:---[\t ]*|\.\.\.)(?:\r?\n|$)/;

function isTabOrSpace(character: string | undefined): boolean {
	return character === " " || character === "\t";
}

/** Parsed by hand: a regex with a lazy path before optional whitespace backtracks quadratically. */
function includeMarkerPath(line: string): string | undefined {
	const start = markerStart.exec(line);
	if (!start) {
		return;
	}
	let end = line.endsWith("\r") ? line.length - 1 : line.length;
	while (end > start[0].length && isTabOrSpace(line[end - 1])) {
		end--;
	}
	if (!line.startsWith("-->", end - 3)) {
		return;
	}
	const body = line.slice(start[0].length, end - 3);
	if (!body || /[\r\n]/.test(body)) {
		return;
	}
	return body.trim();
}

/** Include directives must be standalone and outside fenced code blocks. */
function includeLines(markdown: string): Map<number, string> {
	const includes = new Map<number, string>();
	let fence: string | undefined;
	for (const [index, sourceLine] of markdown.split("\n").entries()) {
		const line = sourceLine.endsWith("\r") ? sourceLine.slice(0, -1) : sourceLine;
		// The rest must match anything, or a failed match backtracks over the whole delimiter.
		const delimiter = /^ {0,3}(`{3,}|~{3,})([^]*)$/.exec(line);
		// A backtick after an opening backtick fence makes it inline code.
		if (delimiter && (fence || delimiter[1]![0] !== "`" || !delimiter[2]!.includes("`"))) {
			if (!fence) {
				fence = delimiter[1];
			} else if (
				delimiter[1]![0] === fence[0] &&
				delimiter[1]!.length >= fence.length &&
				!delimiter[2]!.trim()
			) {
				fence = undefined;
			}
			continue;
		}
		if (!fence) {
			const path = includeMarkerPath(line);
			if (path !== undefined) {
				includes.set(index, path);
			}
		}
	}
	return includes;
}

export function markdownIncludePaths(markdown: string): string[] {
	return [...includeLines(markdown).values()];
}

export function hasMarkdownIncludes(markdown: string): boolean {
	return includeLines(markdown).size > 0;
}

export function resolveIncludePath(parent: string, path: string): string | undefined {
	if (/^(?:\/|[a-z][a-z\d+.-]*:)/i.test(path) || /[\\?#]/.test(path) || path.includes("\0")) {
		return;
	}
	const parts = parent.split("/").slice(0, -1);
	for (const part of path.split("/")) {
		if (part === "..") {
			if (!parts.length) {
				return;
			}
			parts.pop();
		} else if (part && part !== ".") {
			parts.push(part);
		}
	}
	return parts.join("/");
}

/** File reads are cached for the lifetime of one expansion. */
export async function expandMarkdownIncludes(
	markdown: string,
	currentFileId: string,
	readFile: (fileId: string) => Promise<string | undefined>,
	onSourceLines?: (lines: number[]) => void,
	onIncludeError?: (issue: { source: string; path: string; message: string }) => void,
): Promise<string> {
	let count = 0;
	let characters = markdown.length;
	const cache = new Map<string, Promise<string | undefined>>();
	async function expand(
		source: string,
		parent: string,
		ancestors: ReadonlySet<string>,
		depth: number,
	): Promise<string> {
		const includes = includeLines(source);
		const lines = source.split("\n");
		for (const [index, path] of includes) {
			const error = (message: string) => {
				onIncludeError?.({ source: parent, path, message });
				return `> **Include error:** ${message}`;
			};
			const fileId = resolveIncludePath(parent, path);
			if (!fileId) {
				lines[index] = error("invalid include path");
			} else if (!/\.(md|markdown)$/i.test(fileId)) {
				lines[index] = error("only Markdown files can be included");
			} else if (depth >= MAX_DEPTH) {
				lines[index] = error("include depth limit reached");
			} else if (ancestors.has(fileId)) {
				lines[index] = error("circular include");
			} else if (++count > MAX_INCLUDES || characters > MAX_CHARACTERS) {
				lines[index] = error("include size limit reached");
			} else {
				let pending = cache.get(fileId);
				if (!pending) {
					pending = readFile(fileId);
					cache.set(fileId, pending);
				}
				const content = await pending;
				characters += content?.length ?? 0;
				lines[index] =
					content === undefined
						? error("file not found")
						: characters > MAX_CHARACTERS
							? error("include size limit reached")
							: await expand(
									content.replace(frontmatter, ""),
									fileId,
									new Set([...ancestors, fileId]),
									depth + 1,
								);
			}
		}
		if (depth === 0) {
			onSourceLines?.(lines.flatMap((line, index) => line.split("\n").map(() => index + 1)));
		}
		return lines.join("\n");
	}
	return await expand(markdown, currentFileId, new Set([currentFileId]), 0);
}
