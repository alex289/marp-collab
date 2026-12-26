import { parseSlidePresenterComments } from "./presenter-comments.ts";
import { closesFence, getFence, splitSourceLines, type Fence } from "./slide-count.ts";

export type OutlineItem = {
	level: number;
	text: string;
	line: number;
	presenter: string | null;
};

export type OutlineSlideContext = {
	/** 0-based start lines for each slide, as reported by Marp. */
	startLines: readonly number[];
	/** Per-slide HTML comments, as reported by Marp. */
	comments: readonly (readonly string[])[];
	/**
	 * Optional map from 0-based expanded line index to 1-based source line number
	 * (for decks expanded with `<!-- @include: ... -->`).
	 */
	sourceLines?: readonly number[];
};

const thematicBreak = /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const setextH2Underline = /^ {0,3}-+[ \t]*$/;
const atxHeading = /^\s{0,3}(#{1,6})\s+([^]*)$/;
const nonParagraphLine = /^(?:\s{0,3}(?:#{1,6}(?:\s|$)|>|(?:[-*+]|[0-9]{1,9}[.)])(?:\s|$))|\s*\|)/;
const indentedCodeLine = /^(?: {4}|\t)/;

/** Removes a closing `##` sequence, which must follow whitespace. */
function stripClosingHashes(heading: string): string {
	const text = heading.trim();
	let end = text.length;
	while (text[end - 1] === "#") {
		end -= 1;
	}
	return /[ \t]/.test(text[end - 1] ?? "") ? text.slice(0, end).trimEnd() : text;
}

function findFrontMatterEnd(lines: readonly { text: string }[]): number {
	if (lines[0]?.text.trim() !== "---") {
		return 0;
	}

	for (let index = 1; index < lines.length; index += 1) {
		const trimmed = lines[index].text.trim();
		if (trimmed === "---" || trimmed === "...") {
			return index + 1;
		}
	}

	return 0;
}

function findSlideIndex(startLines: readonly number[], lineIndex: number): number {
	let lo = 1;
	let hi = startLines.length;
	while (lo < hi) {
		const mid = (lo + hi) >>> 1;
		if (startLines[mid]! <= lineIndex) {
			lo = mid + 1;
		} else {
			hi = mid;
		}
	}
	return lo - 1;
}

function scanClosedComments(lines: readonly string[], startLine: number) {
	const text = lines.slice(startLine).join("\n");
	const comments: Array<{ startLine: number; endLine: number; text: string }> = [];
	const failedBacktickRuns = new Set<number>();
	let line = startLine;
	let cursor = 0;

	const advanceTo = (target: number) => {
		for (let index = cursor; index < target; index += 1) {
			if (text[index] === "\n") {
				line += 1;
			}
		}
		cursor = target;
	};

	const findBlankLineEnd = (from: number) => {
		let index = from;
		while (index < text.length) {
			const nl = text.indexOf("\n", index);
			if (nl === -1) {
				return text.length;
			}
			let next = nl + 1;
			while (next < text.length && (text[next] === " " || text[next] === "\t")) {
				next += 1;
			}
			if (next < text.length && text[next] === "\n") {
				return nl;
			}
			index = nl + 1;
		}
		return text.length;
	};

	let paragraphEnd = findBlankLineEnd(0);

	while (cursor < text.length) {
		if (cursor > paragraphEnd) {
			failedBacktickRuns.clear();
			paragraphEnd = findBlankLineEnd(cursor);
		}

		if (text[cursor] === "`") {
			let runEnd = cursor;
			while (runEnd < text.length && text[runEnd] === "`") {
				runEnd += 1;
			}
			const runLength = runEnd - cursor;
			if (!failedBacktickRuns.has(runLength)) {
				let search = runEnd;
				let matchedEnd = -1;
				while (search < paragraphEnd) {
					const found = text.indexOf("`", search);
					if (found === -1 || found >= paragraphEnd) {
						break;
					}
					let end = found;
					while (end < paragraphEnd && text[end] === "`") {
						end += 1;
					}
					if (end - found === runLength) {
						matchedEnd = end;
						break;
					}
					search = end;
				}
				if (matchedEnd !== -1) {
					advanceTo(matchedEnd);
					continue;
				}
				failedBacktickRuns.add(runLength);
			}
			advanceTo(runEnd);
			continue;
		}

		if (text.startsWith("<!--", cursor)) {
			const closeIndex = text.indexOf("-->", cursor + 4);
			if (closeIndex === -1) {
				break;
			}
			const commentStartLine = line;
			const commentText = text.slice(cursor + 4, closeIndex);
			advanceTo(closeIndex + 3);
			comments.push({ startLine: commentStartLine, endLine: line, text: commentText });
			continue;
		}

		if (text[cursor] === "\n") {
			line += 1;
		}
		cursor += 1;
	}

	return comments;
}

function resolveFallbackSlidePresenters(
	lines: readonly { text: string }[],
	contentStartLine: number,
	fencedLines: ReadonlySet<number>,
): { startLines: number[]; presenters: Array<string | null> } {
	const indentedCodeLines = new Set<number>();
	for (let index = contentStartLine; index < lines.length; index += 1) {
		if (fencedLines.has(index) || !indentedCodeLine.test(lines[index].text)) {
			continue;
		}
		if (index === contentStartLine) {
			indentedCodeLines.add(index);
			continue;
		}
		const previous = lines[index - 1].text;
		if (
			previous.trim().length === 0 ||
			fencedLines.has(index - 1) ||
			indentedCodeLines.has(index - 1) ||
			atxHeading.test(previous) ||
			thematicBreak.test(previous)
		) {
			indentedCodeLines.add(index);
		}
	}

	const maskedLines = lines.map((entry, index) =>
		fencedLines.has(index) || indentedCodeLines.has(index) ? "" : entry.text,
	);
	const comments = scanClosedComments(maskedLines, contentStartLine);
	const commentLines = new Set<number>();
	for (const comment of comments) {
		for (let line = comment.startLine; line <= comment.endLine; line += 1) {
			commentLines.add(line);
		}
	}

	const startLines = [0];
	const dividerLines = new Set<number>();

	for (let index = contentStartLine; index < lines.length; index += 1) {
		if (fencedLines.has(index) || indentedCodeLines.has(index) || commentLines.has(index)) {
			continue;
		}
		const line = lines[index].text;
		if (!thematicBreak.test(line)) {
			continue;
		}
		if (setextH2Underline.test(line) && index > contentStartLine) {
			const previous = lines[index - 1].text;
			const previousIsParagraph =
				previous.trim().length > 0 &&
				!fencedLines.has(index - 1) &&
				!indentedCodeLines.has(index - 1) &&
				!commentLines.has(index - 1) &&
				!dividerLines.has(index - 1) &&
				!nonParagraphLine.test(previous);
			if (previousIsParagraph) {
				continue;
			}
		}
		dividerLines.add(index);
		startLines.push(index);
	}

	const commentsBySlide: string[][] = Array.from({ length: startLines.length }, () => []);
	for (const comment of comments) {
		const slideIndex = findSlideIndex(startLines, comment.startLine);
		commentsBySlide[slideIndex].push(comment.text);
	}

	return {
		startLines,
		presenters: commentsBySlide.map((bucket) => parseSlidePresenterComments(bucket).presenter),
	};
}

export function parseMarkdownOutline(
	markdown: string,
	slideContext?: OutlineSlideContext,
): OutlineItem[] {
	const lines = splitSourceLines(markdown);
	const contentStartLine = findFrontMatterEnd(lines);
	const fencedLines = new Set<number>();
	const headings: Array<{ level: number; text: string; line: number }> = [];
	let fence: Fence | null = null;

	for (let index = contentStartLine; index < lines.length; index += 1) {
		const line = lines[index].text;

		if (fence) {
			fencedLines.add(index);
			if (closesFence(line, fence)) {
				fence = null;
			}

			continue;
		}

		const nextFence = getFence(line);

		if (nextFence) {
			fencedLines.add(index);
			fence = nextFence;
			continue;
		}

		// CommonMark allows ATX headings to be indented up to three spaces;
		// four leading spaces would make the line an indented code block.
		const heading = line.match(atxHeading);

		if (!heading) {
			continue;
		}

		const text = stripClosingHashes(heading[2]);

		headings.push({
			level: heading[1].length,
			text,
			line: index + 1,
		});
	}

	if (headings.length === 0) {
		return [];
	}

	if (slideContext && slideContext.startLines.length > 0) {
		const presenters = slideContext.startLines.map(
			(_, index) => parseSlidePresenterComments(slideContext.comments[index] ?? []).presenter,
		);
		let sourceToExpanded: Map<number, number> | null = null;
		if (slideContext.sourceLines && slideContext.sourceLines.length > 0) {
			sourceToExpanded = new Map();
			for (let index = 0; index < slideContext.sourceLines.length; index += 1) {
				const sourceLine = slideContext.sourceLines[index];
				if (!sourceToExpanded.has(sourceLine)) {
					sourceToExpanded.set(sourceLine, index);
				}
			}
		}

		return headings.map((heading) => {
			const lineIndex = sourceToExpanded ? sourceToExpanded.get(heading.line) : heading.line - 1;
			if (lineIndex === undefined) {
				return { ...heading, presenter: null };
			}
			return {
				...heading,
				presenter: presenters[findSlideIndex(slideContext.startLines, lineIndex)] ?? null,
			};
		});
	}

	const fallback = resolveFallbackSlidePresenters(lines, contentStartLine, fencedLines);

	return headings.map((heading) => ({
		...heading,
		presenter: fallback.presenters[findSlideIndex(fallback.startLines, heading.line - 1)] ?? null,
	}));
}
