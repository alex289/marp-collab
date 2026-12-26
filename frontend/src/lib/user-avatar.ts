/**
 * Used for avatars and editor cursors: white text on each color passes WCAG AA (>= 4.5:1), and
 * each color stays visible as a thin cursor on the dark editor background (>= 3:1).
 */
export const USER_COLOR_PALETTE = [
	"#c2410c",
	"#b45309",
	"#4d7c0f",
	"#15803d",
	"#0f766e",
	"#0e7490",
	"#0369a1",
	"#2563eb",
	"#5850ec",
	"#7c3aed",
	"#9333ea",
	"#c026d3",
	"#db2777",
	"#e11d48",
] as const;

const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const pictographicPattern = /[\p{Extended_Pictographic}\p{Regional_Indicator}]/u;

function hashString(value: string): number {
	let hash = 0;
	for (let index = 0; index < value.length; index += 1) {
		hash = (hash << 5) - hash + value.charCodeAt(index);
		hash |= 0;
	}
	return Math.abs(hash);
}

/** Based on the name because presenter comments identify people only by name. */
export function getUserColor(name: string): string {
	const normalized = name.trim().toLowerCase();
	return USER_COLOR_PALETTE[hashString(normalized) % USER_COLOR_PALETTE.length]!;
}

export function getUserAvatarBackground(name: string): string {
	const color = getUserColor(name);
	return `linear-gradient(145deg, ${color}, color-mix(in oklab, ${color} 68%, black))`;
}

function firstGrapheme(value: string): string {
	for (const { segment } of graphemeSegmenter.segment(value)) {
		return segment;
	}
	return "";
}

function singleInitial(word: string): string {
	const grapheme = firstGrapheme(word);
	if (!grapheme) {
		return "";
	}
	if (pictographicPattern.test(grapheme)) {
		return grapheme;
	}
	// Take the first grapheme after uppercasing so ligatures like ß -> SS stay a single letter.
	return firstGrapheme(grapheme.toUpperCase());
}

export function getUserInitials(name: string, maxLetters: 1 | 2 = 2): string {
	const parts = name.trim().split(/\s+/).filter(Boolean);
	const first = singleInitial(parts[0] ?? "");
	if (maxLetters === 1 || parts.length <= 1 || pictographicPattern.test(first)) {
		return first;
	}

	const last = singleInitial(parts.at(-1) ?? "");
	return pictographicPattern.test(last) ? first : `${first}${last}`;
}
