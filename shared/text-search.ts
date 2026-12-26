export type TextSearchMatch = {
	line: number;
	column: number;
	startOffset: number;
	endOffset: number;
	matchedText: string;
	linePreview: string;
	/** Zero-based offset of the match within `linePreview` (defaults to `column - 1`). */
	previewOffset?: number;
};

type TextSearchOptions = {
	caseSensitive?: boolean;
	maxMatches?: number;
};

type MatchPreviewSegments = {
	before: string;
	match: string;
	after: string;
};

const MAX_LINE_PREVIEW_LENGTH = 240;
const MAX_LINE_PREVIEW_LEADING = 80;
const MAX_LINE_PREVIEW_TRAILING = 120;

function isLowSurrogate(codeUnit: number): boolean {
	return codeUnit >= 0xdc00 && codeUnit <= 0xdfff;
}

function isHighSurrogate(codeUnit: number): boolean {
	return codeUnit >= 0xd800 && codeUnit <= 0xdbff;
}

function sliceSafeStart(value: string, start: number): string {
	let index = Math.max(0, start);
	if (index < value.length && isLowSurrogate(value.charCodeAt(index))) {
		index += 1;
	}
	return value.slice(index);
}

function sliceSafeEnd(value: string, end: number): string {
	let index = Math.min(value.length, end);
	if (index > 0 && isHighSurrogate(value.charCodeAt(index - 1))) {
		index -= 1;
	}
	return value.slice(0, index);
}

function buildLinePreview(
	lineText: string,
	columnIndex: number,
	matchLength: number,
): { linePreview: string; previewOffset: number } {
	if (lineText.length <= MAX_LINE_PREVIEW_LENGTH) {
		return { linePreview: lineText, previewOffset: columnIndex };
	}

	const matchEnd = Math.min(lineText.length, columnIndex + matchLength);
	const clipStart = Math.max(0, columnIndex - MAX_LINE_PREVIEW_LEADING);
	const clipEnd = Math.min(lineText.length, matchEnd + MAX_LINE_PREVIEW_TRAILING);

	const rawLeading =
		clipStart > 0
			? sliceSafeStart(lineText.slice(0, columnIndex), clipStart)
			: lineText.slice(0, columnIndex);
	const leading = clipStart > 0 ? `…${rawLeading}` : rawLeading;
	const matched = lineText.slice(columnIndex, matchEnd);
	const rawTrailing =
		clipEnd < lineText.length
			? sliceSafeEnd(lineText.slice(matchEnd), clipEnd - matchEnd)
			: lineText.slice(matchEnd);
	const trailing = clipEnd < lineText.length ? `${rawTrailing}…` : rawTrailing;

	return {
		linePreview: `${leading}${matched}${trailing}`,
		previewOffset: leading.length,
	};
}

function findLineEnd(content: string, from: number): number {
	for (let i = from; i < content.length; i += 1) {
		const code = content.charCodeAt(i);
		if (code === 10 || code === 13) {
			return i;
		}
	}
	return content.length;
}

export function findTextMatches(
	content: string,
	query: string,
	options: TextSearchOptions = {},
): TextSearchMatch[] {
	if (query === "") {
		return [];
	}

	const { caseSensitive = false, maxMatches } = options;
	if (maxMatches !== undefined && maxMatches <= 0) {
		return [];
	}

	const matches: TextSearchMatch[] = [];
	const pattern = matchPattern(query, caseSensitive);

	// Advance line tracking lazily only up to each match, avoiding O(N) line-span
	// allocations on non-matching files or early `maxMatches` exits.
	let lineNumber = 1;
	let lineStart = 0;
	let scanOffset = 0;
	let cachedLineStart = -1;
	let cachedLineText = "";

	for (const { 0: matchedText, index: startOffset } of content.matchAll(pattern)) {
		while (scanOffset < startOffset) {
			const code = content.charCodeAt(scanOffset);
			if (code === 10) {
				lineNumber += 1;
				scanOffset += 1;
				lineStart = scanOffset;
			} else if (code === 13) {
				lineNumber += 1;
				scanOffset += content.charCodeAt(scanOffset + 1) === 10 ? 2 : 1;
				lineStart = scanOffset;
			} else {
				scanOffset += 1;
			}
		}

		if (cachedLineStart !== lineStart) {
			cachedLineStart = lineStart;
			cachedLineText = content.slice(lineStart, findLineEnd(content, lineStart));
		}

		const columnIndex = startOffset - lineStart;
		const { linePreview, previewOffset } = buildLinePreview(
			cachedLineText,
			columnIndex,
			matchedText.length,
		);
		matches.push({
			line: lineNumber,
			column: columnIndex + 1,
			startOffset,
			endOffset: startOffset + matchedText.length,
			matchedText,
			linePreview,
			...(previewOffset !== columnIndex ? { previewOffset } : {}),
		});

		if (maxMatches !== undefined && matches.length >= maxMatches) {
			break;
		}
	}

	return matches;
}

function matchPattern(query: string, caseSensitive: boolean): RegExp {
	return new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), caseSensitive ? "gu" : "giu");
}

/** Unlike `findTextMatches`, builds no per-match previews, which huge match counts can't afford. */
export function replaceTextMatches(
	content: string,
	query: string,
	replacement: string,
	caseSensitive = false,
): { text: string; count: number } {
	if (query === "") {
		return { text: content, count: 0 };
	}
	let count = 0;
	const text = content.replace(matchPattern(query, caseSensitive), () => {
		count += 1;
		return replacement;
	});
	return { text, count };
}

export function isCurrentTextMatch(
	content: string,
	match: Pick<TextSearchMatch, "startOffset" | "endOffset" | "matchedText">,
): boolean {
	const { startOffset, endOffset, matchedText } = match;
	return (
		Number.isInteger(startOffset) &&
		Number.isInteger(endOffset) &&
		startOffset >= 0 &&
		endOffset <= content.length &&
		endOffset - startOffset === matchedText.length &&
		matchedText.length > 0 &&
		content.slice(startOffset, endOffset) === matchedText
	);
}

/** Splits a match's line preview into before/match/after segments, trimming long leading context. */
export function getMatchPreviewSegments(
	match: Pick<TextSearchMatch, "column" | "matchedText" | "linePreview" | "previewOffset">,
	maxLeadingChars = 24,
): MatchPreviewSegments {
	const start = Math.max(0, match.previewOffset ?? match.column - 1);
	const end = Math.min(match.linePreview.length, start + match.matchedText.length);
	const rawBefore = match.linePreview.slice(0, start);
	const before =
		rawBefore.length > maxLeadingChars
			? `…${sliceSafeStart(rawBefore, rawBefore.length - maxLeadingChars)}`
			: rawBefore;
	return {
		before,
		match: match.linePreview.slice(start, end),
		after: match.linePreview.slice(end),
	};
}
