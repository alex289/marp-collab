import type { Text } from "@codemirror/state";
import { closesFence, getFence, type Fence } from "../../lib/slide-count.ts";

export type DocDeckScan = {
	lineCount: number;
	/** 0-based index of the first line after leading YAML front matter. */
	contentLineIndex: number;
	/** 0-based line indices of slide divider lines (`---`). */
	dividerLineIndices: number[];
};

const isDivider = (line: string) => /^\s*-{3,}\s*$/.test(line);

const scanCache = new WeakMap<Text, DocDeckScan>();

/**
 * Scans frontmatter bounds and slide dividers directly over CodeMirror's `Text`
 * line iterator, caching per immutable `Text` instance so all editor extensions
 * share one scan per document revision.
 */
export function scanDocDeck(doc: Text): DocDeckScan {
	const cached = scanCache.get(doc);
	if (cached) {
		return cached;
	}

	const lineCount = doc.lines;
	let contentLineIndex = 0;

	if (lineCount > 1 && doc.line(1).text.trim() === "---") {
		const iter = doc.iterLines(2);
		let lineIndex = 1;
		while (!iter.next().done) {
			const trimmed = iter.value.trim();
			if (trimmed === "---" || trimmed === "...") {
				contentLineIndex = lineIndex + 1;
				break;
			}
			lineIndex += 1;
		}
	}

	const dividerLineIndices: number[] = [];
	let fence: Fence | null = null;
	const startLineNumber = contentLineIndex + 1;

	if (startLineNumber <= lineCount) {
		const iter = doc.iterLines(startLineNumber);
		let lineIndex = contentLineIndex;
		while (!iter.next().done) {
			const line = iter.value;
			if (fence) {
				if (closesFence(line, fence)) {
					fence = null;
				}
			} else {
				const nextFence = getFence(line);
				if (nextFence) {
					fence = nextFence;
				} else if (isDivider(line)) {
					dividerLineIndices.push(lineIndex);
				}
			}
			lineIndex += 1;
		}
	}

	const result: DocDeckScan = { lineCount, contentLineIndex, dividerLineIndices };
	scanCache.set(doc, result);
	return result;
}

/** Binary search for an exact 0-based divider line index; returns -1 if absent. */
export function findDividerPosition(
	dividerLineIndices: readonly number[],
	lineIndex: number,
): number {
	let lo = 0;
	let hi = dividerLineIndices.length - 1;
	while (lo <= hi) {
		const mid = (lo + hi) >>> 1;
		const value = dividerLineIndices[mid]!;
		if (value === lineIndex) {
			return mid;
		}
		if (value < lineIndex) {
			lo = mid + 1;
		} else {
			hi = mid - 1;
		}
	}
	return -1;
}

/** Counts whitespace-delimited words directly on `Text` without allocating a full string or array. */
export function countWordsInDoc(doc: Text): number {
	let words = 0;
	const iter = doc.iterLines();
	while (!iter.next().done) {
		const line = iter.value;
		let inWord = false;
		for (let i = 0; i < line.length; i += 1) {
			const code = line.charCodeAt(i);
			const isSpace =
				code === 32 ||
				code === 9 ||
				code === 13 ||
				code === 10 ||
				code === 12 ||
				code === 160 ||
				(code > 127 && /\s/.test(line[i]!));
			if (isSpace) {
				inWord = false;
			} else if (!inWord) {
				inWord = true;
				words += 1;
			}
		}
	}
	return words;
}
