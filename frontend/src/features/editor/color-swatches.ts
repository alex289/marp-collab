import { RangeSetBuilder, type Extension, type Text } from "@codemirror/state";
import {
	Decoration,
	type DecorationSet,
	EditorView,
	ViewPlugin,
	WidgetType,
} from "@codemirror/view";
import { closesFence, getFence, scanDeck, type Fence } from "../../lib/slide-count.ts";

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

function findCssColors(source: string): ColorMatch[] {
	const matches: ColorMatch[] = [];
	let index = 0;
	let segmentStart = 0;

	while (index < source.length) {
		if (source[index] === "/" && source[index + 1] === "*") {
			if (index > segmentStart) {
				collectColorsInSpan(source.slice(segmentStart, index), segmentStart, matches);
			}
			const end = source.indexOf("*/", index + 2);
			index = end === -1 ? source.length : end + 2;
			segmentStart = index;
			continue;
		}
		index += 1;
	}

	if (segmentStart < source.length) {
		collectColorsInSpan(source.slice(segmentStart), segmentStart, matches);
	}

	return matches;
}

function findMarkdownColors(doc: Text): ColorMatch[] {
	const matches: ColorMatch[] = [];
	const source = doc.toString();
	const scan = scanDeck(source);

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

		if (!inComment && !inStyleTag) {
			if (fence) {
				if (closesFence(line.text, fence)) {
					fence = null;
				}
				continue;
			}
			const nextFence = getFence(line.text);
			if (nextFence) {
				fence = nextFence;
				continue;
			}
		}

		if (inStyleTag) {
			const closeIdx = line.text.search(/<\/style\s*>/i);
			if (closeIdx !== -1) {
				collectColorsInSpan(line.text.slice(0, closeIdx), line.from, matches);
				inStyleTag = false;
			} else {
				collectColorsInSpan(line.text, line.from, matches);
			}
			continue;
		}

		const styleStart = line.text.search(/<style\b/i);
		const styleTagEnd = styleStart === -1 ? -1 : line.text.indexOf(">", styleStart);
		if (styleTagEnd !== -1) {
			const afterOpen = styleTagEnd + 1;
			const closeIdx = line.text.slice(afterOpen).search(/<\/style\s*>/i);
			if (closeIdx !== -1) {
				collectColorsInSpan(
					line.text.slice(afterOpen, afterOpen + closeIdx),
					line.from + afterOpen,
					matches,
				);
			} else {
				collectColorsInSpan(line.text.slice(afterOpen), line.from + afterOpen, matches);
				inStyleTag = true;
			}
			continue;
		}

		if (inComment) {
			const closeIdx = line.text.indexOf("-->");
			if (closeIdx !== -1) {
				collectColorsInSpan(line.text.slice(0, closeIdx), line.from, matches);
				inComment = false;
			} else {
				collectColorsInSpan(line.text, line.from, matches);
			}
			continue;
		}

		const commentOpen = line.text.indexOf("<!--");
		if (commentOpen !== -1) {
			const closeIdx = line.text.indexOf("-->", commentOpen + 4);
			if (closeIdx !== -1) {
				const body = line.text.slice(commentOpen + 4, closeIdx);
				if (/_?(?:color|backgroundColor)\s*:/i.test(body)) {
					collectColorsInSpan(body, line.from + commentOpen + 4, matches);
				}
			} else {
				collectColorsInSpan(line.text.slice(commentOpen + 4), line.from + commentOpen + 4, matches);
				inComment = true;
			}
			continue;
		}

		const styleAttrRegex = /\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
		for (const attr of line.text.matchAll(styleAttrRegex)) {
			const inner = attr[1] ?? attr[2] ?? "";
			if (!inner || attr.index === undefined) {
				continue;
			}
			const innerOffset = attr.index + attr[0].indexOf(inner);
			collectColorsInSpan(inner, line.from + innerOffset, matches);
		}
	}

	return matches;
}

export function findColorMatches(doc: Text, kind: "markdown" | "css"): ColorMatch[] {
	return kind === "css" ? findCssColors(doc.toString()) : findMarkdownColors(doc);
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

function buildColorDecorations(view: EditorView, kind: "markdown" | "css"): DecorationSet {
	const builder = new RangeSetBuilder<Decoration>();
	const matches = findColorMatches(view.state.doc, kind);
	const readOnly = view.state.readOnly;

	for (const match of matches) {
		if (typeof CSS !== "undefined" && typeof CSS.supports === "function") {
			if (!CSS.supports("color", match.value)) {
				continue;
			}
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

	return builder.finish();
}

export function colorSwatchesExtension(kind: "markdown" | "css"): Extension {
	return ViewPlugin.fromClass(
		class {
			decorations: DecorationSet;
			constructor(view: EditorView) {
				this.decorations = buildColorDecorations(view, kind);
			}
			update(update: { docChanged: boolean; view: EditorView }) {
				if (update.docChanged) {
					this.decorations = buildColorDecorations(update.view, kind);
				}
			}
		},
		{
			decorations: (value) => value.decorations,
		},
	);
}
