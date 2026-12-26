import { RangeSetBuilder, type Extension, type Text } from "@codemirror/state";
import {
	Decoration,
	type DecorationSet,
	EditorView,
	ViewPlugin,
	type ViewUpdate,
	WidgetType,
} from "@codemirror/view";
import { closesFence, getFence, type Fence } from "../../lib/slide-count.ts";
import { scanDocDeck } from "./deck-scan-cache.ts";

export type ColorMatch = {
	from: number;
	to: number;
	value: string;
};

const COLOR_TOKEN_REGEX =
	/#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})\b|\b(?:rgba?|hsla?|oklch)\(\s*[^()\n]{1,60}\)/g;

const HEX_SHORT_REGEX = /^#([0-9a-fA-F])([0-9a-fA-F])([0-9a-fA-F])([0-9a-fA-F])?$/;
const HEX_LONG_REGEX = /^#([0-9a-fA-F]{6})([0-9a-fA-F]{2})?$/;
const RGB_REGEX = /^rgba?\(\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})/i;

export function toPickerHex(value: string): string {
	const trimmed = value.trim();
	const short = HEX_SHORT_REGEX.exec(trimmed);
	if (short) {
		return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toLowerCase();
	}
	const long = HEX_LONG_REGEX.exec(trimmed);
	if (long) {
		return `#${long[1]}`.toLowerCase();
	}
	const rgb = RGB_REGEX.exec(trimmed);
	if (rgb) {
		const channels = [rgb[1], rgb[2], rgb[3]].map((part) =>
			Math.min(255, Math.max(0, Number(part)))
				.toString(16)
				.padStart(2, "0"),
		);
		return `#${channels.join("")}`;
	}
	return "#000000";
}

function collectColorsInSpan(text: string, baseOffset: number, matches: ColorMatch[]): void {
	COLOR_TOKEN_REGEX.lastIndex = 0;
	let match = COLOR_TOKEN_REGEX.exec(text);
	while (match) {
		const value = match[0];
		const from = baseOffset + match.index;
		matches.push({ from, to: from + value.length, value });
		match = COLOR_TOKEN_REGEX.exec(text);
	}
}

const STYLE_ATTR_REGEX = /\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;

function findCssColors(source: string): ColorMatch[] {
	const matches: ColorMatch[] = [];
	let segmentStart = 0;

	while (segmentStart < source.length) {
		const commentStart = source.indexOf("/*", segmentStart);
		if (commentStart === -1) {
			collectColorsInSpan(source.slice(segmentStart), segmentStart, matches);
			break;
		}
		if (commentStart > segmentStart) {
			collectColorsInSpan(source.slice(segmentStart, commentStart), segmentStart, matches);
		}
		const commentEnd = source.indexOf("*/", commentStart + 2);
		if (commentEnd === -1) {
			break;
		}
		segmentStart = commentEnd + 2;
	}

	return matches;
}

function findMarkdownColors(doc: Text): ColorMatch[] {
	const matches: ColorMatch[] = [];
	const scan = scanDocDeck(doc);

	for (let lineNumber = 1; lineNumber <= scan.contentLineIndex; lineNumber += 1) {
		const line = doc.line(lineNumber);
		if (/^\s*(?:color|backgroundColor)\s*:/i.test(line.text)) {
			collectColorsInSpan(line.text, line.from, matches);
		}
	}

	let fence: Fence | null = null;
	let inStyleTag = false;
	let inComment = false;

	for (let lineNumber = scan.contentLineIndex + 1; lineNumber <= doc.lines; lineNumber += 1) {
		const line = doc.line(lineNumber);
		const text = line.text;

		if (!inComment && !inStyleTag) {
			if (fence) {
				if (closesFence(text, fence)) {
					fence = null;
				}
				continue;
			}
			const nextFence = getFence(text);
			if (nextFence) {
				fence = nextFence;
				continue;
			}
		}

		if (inStyleTag) {
			const closeIdx = text.search(/<\/style\s*>/i);
			if (closeIdx !== -1) {
				collectColorsInSpan(text.slice(0, closeIdx), line.from, matches);
				inStyleTag = false;
			} else {
				collectColorsInSpan(text, line.from, matches);
			}
			continue;
		}

		if (text.includes("<")) {
			const styleStart = text.search(/<style\b/i);
			const styleTagEnd = styleStart === -1 ? -1 : text.indexOf(">", styleStart);
			if (styleTagEnd !== -1) {
				const afterOpen = styleTagEnd + 1;
				const closeIdx = text.slice(afterOpen).search(/<\/style\s*>/i);
				if (closeIdx !== -1) {
					collectColorsInSpan(
						text.slice(afterOpen, afterOpen + closeIdx),
						line.from + afterOpen,
						matches,
					);
				} else {
					collectColorsInSpan(text.slice(afterOpen), line.from + afterOpen, matches);
					inStyleTag = true;
				}
				continue;
			}
		}

		if (inComment) {
			const closeIdx = text.indexOf("-->");
			if (closeIdx !== -1) {
				collectColorsInSpan(text.slice(0, closeIdx), line.from, matches);
				inComment = false;
			} else {
				collectColorsInSpan(text, line.from, matches);
			}
			continue;
		}

		const commentOpen = text.indexOf("<!--");
		if (commentOpen !== -1) {
			const closeIdx = text.indexOf("-->", commentOpen + 4);
			if (closeIdx !== -1) {
				const body = text.slice(commentOpen + 4, closeIdx);
				if (/_?(?:color|backgroundColor)\s*:/i.test(body)) {
					collectColorsInSpan(body, line.from + commentOpen + 4, matches);
				}
			} else {
				collectColorsInSpan(text.slice(commentOpen + 4), line.from + commentOpen + 4, matches);
				inComment = true;
			}
			continue;
		}

		if (text.includes("style") || text.includes("STYLE")) {
			STYLE_ATTR_REGEX.lastIndex = 0;
			for (const attr of text.matchAll(STYLE_ATTR_REGEX)) {
				const inner = attr[1] ?? attr[2] ?? "";
				if (!inner || attr.index === undefined) {
					continue;
				}
				const innerOffset = attr.index + attr[0].indexOf(inner);
				collectColorsInSpan(inner, line.from + innerOffset, matches);
			}
		}
	}

	return matches;
}

const cssColorCache = new WeakMap<Text, ColorMatch[]>();
const markdownColorCache = new WeakMap<Text, ColorMatch[]>();

export function findColorMatches(doc: Text, kind: "markdown" | "css"): ColorMatch[] {
	const cache = kind === "css" ? cssColorCache : markdownColorCache;
	const cached = cache.get(doc);
	if (cached) {
		return cached;
	}
	const matches = kind === "css" ? findCssColors(doc.toString()) : findMarkdownColors(doc);
	cache.set(doc, matches);
	return matches;
}

const renderedSwatches = new WeakMap<HTMLElement, ColorSwatchWidget>();

class ColorSwatchWidget extends WidgetType {
	readonly from: number;
	readonly to: number;
	readonly color: string;
	readonly readOnly: boolean;

	constructor(from: number, to: number, color: string, readOnly: boolean) {
		super();
		this.from = from;
		this.to = to;
		this.color = color;
		this.readOnly = readOnly;
	}

	eq(other: ColorSwatchWidget): boolean {
		return (
			other.from === this.from &&
			other.to === this.to &&
			other.color === this.color &&
			other.readOnly === this.readOnly
		);
	}

	toDOM(view: EditorView): HTMLElement {
		const wrapper = document.createElement("span");
		wrapper.className = "cm-color-swatch";

		if (!this.readOnly) {
			const input = document.createElement("input");
			input.type = "color";
			input.className = "cm-color-swatch-input";
			input.addEventListener("input", () => {
				const swatch = renderedSwatches.get(wrapper);
				if (
					view.state.readOnly ||
					!swatch ||
					view.state.doc.sliceString(swatch.from, swatch.to) !== swatch.color
				) {
					return;
				}
				view.dispatch({
					changes: { from: swatch.from, to: swatch.to, insert: input.value },
				});
			});
			wrapper.appendChild(input);
		}

		this.render(wrapper);
		return wrapper;
	}

	/** The browser closes an open color picker when its input leaves the page. */
	updateDOM(wrapper: HTMLElement): boolean {
		if (this.readOnly === Boolean(wrapper.querySelector("input"))) {
			return false;
		}
		this.render(wrapper);
		return true;
	}

	private render(wrapper: HTMLElement): void {
		renderedSwatches.set(wrapper, this);
		wrapper.style.backgroundColor = this.color;
		wrapper.title = this.readOnly ? this.color : `Pick color (${this.color})`;
		const input = wrapper.querySelector("input");
		if (input) {
			input.setAttribute("aria-label", `Change color ${this.color}`);
			const pickerColor = toPickerHex(this.color);
			if (input.value !== pickerColor) {
				input.value = pickerColor;
			}
		}
	}

	ignoreEvent(): boolean {
		return true;
	}
}

const colorSupportCache = new Map<string, boolean>();
const MAX_COLOR_SUPPORT_CACHE = 512;

function isSupportedCssColor(value: string): boolean {
	if (typeof CSS === "undefined" || typeof CSS.supports !== "function") {
		return true;
	}
	const cached = colorSupportCache.get(value);
	if (cached !== undefined) {
		return cached;
	}
	const supported = CSS.supports("color", value);
	if (colorSupportCache.size >= MAX_COLOR_SUPPORT_CACHE) {
		colorSupportCache.clear();
	}
	colorSupportCache.set(value, supported);
	return supported;
}

function buildColorDecorations(view: EditorView, kind: "markdown" | "css"): DecorationSet {
	const matches = findColorMatches(view.state.doc, kind);
	if (matches.length === 0) {
		return Decoration.none;
	}

	const builder = new RangeSetBuilder<Decoration>();
	const readOnly = view.state.readOnly;

	for (const { from: rangeFrom, to: rangeTo } of view.visibleRanges) {
		// Binary search for first match with match.from >= rangeFrom.
		let lo = 0;
		let hi = matches.length;
		while (lo < hi) {
			const mid = (lo + hi) >>> 1;
			if (matches[mid]!.from < rangeFrom) {
				lo = mid + 1;
			} else {
				hi = mid;
			}
		}

		for (let i = lo; i < matches.length; i += 1) {
			const match = matches[i]!;
			if (match.from > rangeTo) {
				break;
			}
			if (!isSupportedCssColor(match.value)) {
				continue;
			}
			builder.add(
				match.from,
				match.from,
				Decoration.widget({
					widget: new ColorSwatchWidget(match.from, match.to, match.value, readOnly),
					side: -1,
				}),
			);
		}
	}

	return builder.finish();
}

export function colorSwatchesExtension(kind: "markdown" | "css"): Extension {
	return ViewPlugin.fromClass(
		class {
			decorations: DecorationSet;
			constructor(view: EditorView) {
				this.decorations = buildColorDecorations(view, kind);
			}
			update(update: ViewUpdate) {
				if (
					update.docChanged ||
					update.viewportChanged ||
					update.startState.readOnly !== update.state.readOnly
				) {
					this.decorations = buildColorDecorations(update.view, kind);
				}
			}
		},
		{
			decorations: (value) => value.decorations,
		},
	);
}
