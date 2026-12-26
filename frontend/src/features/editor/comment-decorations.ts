import {
	RangeSetBuilder,
	StateEffect,
	StateField,
	type Extension,
	type Text,
} from "@codemirror/state";
import {
	Decoration,
	type DecorationSet,
	EditorView,
	ViewPlugin,
	type ViewUpdate,
} from "@codemirror/view";
import { closesFence, getFence, type Fence } from "../../lib/slide-count.ts";
import { scanDocDeck } from "./deck-scan-cache.ts";

export type MarpCommentSpan = {
	from: number;
	to: number;
};

const commentSpansCache = new WeakMap<Text, MarpCommentSpan[]>();

export function findMarpComments(doc: Text): MarpCommentSpan[] {
	const cached = commentSpansCache.get(doc);
	if (cached) {
		return cached;
	}
	const spans: MarpCommentSpan[] = [];
	const scan = scanDocDeck(doc);
	const startLine = scan.contentLineIndex + 1;
	let fence: Fence | null = null;
	let commentStart: number | null = null;

	for (let lineNumber = startLine; lineNumber <= doc.lines; lineNumber += 1) {
		const line = doc.line(lineNumber);
		const text = line.text;

		if (commentStart === null) {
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
			if (!text.includes("<!--")) {
				continue;
			}
		}

		let cursor = 0;
		while (cursor < text.length) {
			if (commentStart === null) {
				const openIndex = text.indexOf("<!--", cursor);
				if (openIndex === -1) {
					break;
				}
				const closeIndex = text.indexOf("-->", openIndex + 4);
				if (closeIndex !== -1) {
					spans.push({
						from: line.from + openIndex,
						to: line.from + closeIndex + 3,
					});
					cursor = closeIndex + 3;
					continue;
				}
				commentStart = line.from + openIndex;
				break;
			}

			const closeIndex = text.indexOf("-->", cursor);
			if (closeIndex === -1) {
				break;
			}

			spans.push({
				from: commentStart,
				to: line.from + closeIndex + 3,
			});
			commentStart = null;
			cursor = closeIndex + 3;
		}
	}

	commentSpansCache.set(doc, spans);
	return spans;
}

export const setFocusDimming = StateEffect.define<boolean>();

export function getActiveSlideLineRange(
	doc: Text,
	cursorPos: number,
): { startLine: number; endLine: number } {
	const scan = scanDocDeck(doc);
	const cursorLine = doc.lineAt(cursorPos).number;

	if (scan.contentLineIndex > 0 && cursorLine <= scan.contentLineIndex) {
		return { startLine: 1, endLine: scan.contentLineIndex };
	}

	const dividers = scan.dividerLineIndices;
	// Binary search for the first divider whose 1-based line number is strictly > cursorLine.
	let lo = 0;
	let hi = dividers.length;
	while (lo < hi) {
		const mid = (lo + hi) >>> 1;
		if (dividers[mid]! + 1 <= cursorLine) {
			lo = mid + 1;
		} else {
			hi = mid;
		}
	}

	const startLine = lo > 0 ? dividers[lo - 1]! + 1 : scan.contentLineIndex + 1;
	const endLine = lo < dividers.length ? dividers[lo]! : doc.lines;
	return { startLine, endLine };
}

type FocusDimmingState = {
	enabled: boolean;
	startLine: number;
	endLine: number;
};

const DIMMED_LINE_DECORATION = Decoration.line({ class: "cm-slide-dimmed" });

const focusDimmingState = StateField.define<FocusDimmingState>({
	create: () => ({ enabled: false, startLine: 0, endLine: 0 }),
	update(value, transaction) {
		let enabled = value.enabled;
		let toggled = false;
		for (const effect of transaction.effects) {
			if (effect.is(setFocusDimming)) {
				enabled = effect.value;
				toggled = true;
			}
		}

		if (!enabled) {
			return toggled ? { enabled: false, startLine: 0, endLine: 0 } : value;
		}

		if (toggled || transaction.docChanged || transaction.selection) {
			const range = getActiveSlideLineRange(transaction.newDoc, transaction.newSelection.main.head);
			if (!toggled && range.startLine === value.startLine && range.endLine === value.endLine) {
				return value;
			}
			return { enabled: true, startLine: range.startLine, endLine: range.endLine };
		}

		return value;
	},
});

function buildVisibleFocusDimmingDecorations(
	view: EditorView,
	state: FocusDimmingState,
): DecorationSet {
	if (!state.enabled) {
		return Decoration.none;
	}

	const doc = view.state.doc;
	const builder = new RangeSetBuilder<Decoration>();
	let lastLineAdded = 0;

	for (const { from, to } of view.visibleRanges) {
		const start = Math.max(lastLineAdded + 1, doc.lineAt(from).number);
		const end = doc.lineAt(to).number;
		for (let lineNumber = start; lineNumber <= end; lineNumber += 1) {
			if (lineNumber < state.startLine || lineNumber > state.endLine) {
				const line = doc.line(lineNumber);
				builder.add(line.from, line.from, DIMMED_LINE_DECORATION);
				lastLineAdded = lineNumber;
			}
		}
	}

	return builder.finish();
}

export function focusSlideDimmingExtension(): Extension {
	return [
		focusDimmingState,
		ViewPlugin.fromClass(
			class {
				decorations: DecorationSet;
				constructor(view: EditorView) {
					this.decorations = buildVisibleFocusDimmingDecorations(
						view,
						view.state.field(focusDimmingState),
					);
				}
				update(update: ViewUpdate) {
					const prev = update.startState.field(focusDimmingState);
					const next = update.state.field(focusDimmingState);
					if (prev !== next || (next.enabled && (update.docChanged || update.viewportChanged))) {
						this.decorations = buildVisibleFocusDimmingDecorations(update.view, next);
					}
				}
			},
			{
				decorations: (value) => value.decorations,
			},
		),
	];
}
