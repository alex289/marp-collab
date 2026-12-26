import { computeMinimalSplice } from "../../../shared/collaboration.ts";

export type TextChange = { from: number; to: number; insert: string };

function uniqueLines(lines: readonly string[]): Map<string, number> {
	const indexes = new Map<string, number>();
	const repeated = new Set<string>();
	for (const [index, line] of lines.entries()) {
		if (indexes.has(line)) {
			repeated.add(line);
		}
		indexes.set(line, index);
	}
	for (const line of repeated) {
		indexes.delete(line);
	}
	return indexes;
}

/** Longest run of pairs whose second index increases; the first index already does. */
function longestIncreasing(pairs: ReadonlyArray<readonly [number, number]>) {
	const tails: number[] = [];
	const previous: number[] = [];
	for (const [index, [, value]] of pairs.entries()) {
		let low = 0;
		let high = tails.length;
		while (low < high) {
			const middle = (low + high) >> 1;
			if (pairs[tails[middle]][1] < value) {
				low = middle + 1;
			} else {
				high = middle;
			}
		}
		previous.push(low > 0 ? tails[low - 1] : -1);
		tails[low] = index;
	}
	const result: Array<readonly [number, number]> = [];
	for (let index = tails.at(-1) ?? -1; index !== -1; index = previous[index]) {
		result.push(pairs[index]);
	}
	return result.reverse();
}

const splitLines = (text: string) => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];

/**
 * Lines that occur once in both texts stay in place, so cursors, comments and concurrent edits
 * in them survive a rewrite of the whole document.
 */
export function computeTextChanges(current: string, next: string): TextChange[] {
	const currentLines = splitLines(current);
	const nextLines = splitLines(next);
	const nextIndexes = uniqueLines(nextLines);
	const pairs: Array<readonly [number, number]> = [];
	for (const [line, index] of uniqueLines(currentLines)) {
		const nextIndex = nextIndexes.get(line);
		if (nextIndex !== undefined) {
			pairs.push([index, nextIndex]);
		}
	}
	pairs.sort((a, b) => a[0] - b[0]);

	const changes: TextChange[] = [];
	let line = 0;
	let nextLine = 0;
	let offset = 0;
	for (const [anchor, nextAnchor] of [
		...longestIncreasing(pairs),
		[currentLines.length, nextLines.length] as const,
	]) {
		const before = currentLines.slice(line, anchor).join("");
		const splice = computeMinimalSplice(before, nextLines.slice(nextLine, nextAnchor).join(""));
		if (splice) {
			const from = offset + splice.index;
			changes.push({ from, to: from + splice.deleteCount, insert: splice.insert });
		}
		offset += before.length + (currentLines[anchor]?.length ?? 0);
		line = anchor + 1;
		nextLine = nextAnchor + 1;
	}
	return changes;
}
