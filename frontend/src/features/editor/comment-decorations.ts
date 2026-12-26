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

export type CommentKind = "presenter" | "demo" | "include" | "section" | "directive" | "note";

export type CommentDecorationSpan = {
	from: number;
	to: number;
	kind: CommentKind;
};

const MARP_COMMENT_DIRECTIVE_NAMES = new Set([
	"paginate",
	"header",
	"footer",
	"class",
	"color",
	"backgroundColor",
	"backgroundImage",
	"backgroundPosition",
	"backgroundRepeat",
	"backgroundSize",
	"transition",
	"theme",
	"size",
	"math",
	"lang",
	"tailwind",
	"headingDivider",
	"style",
]);

export function classifyMarpComment(body: string): CommentKind {
	const trimmed = body.trim();
	if (/^@include\s*:/i.test(trimmed)) {
		return "include";
	}
	if (/^presenter\s*:/i.test(trimmed)) {
		return "presenter";
	}
	if (/^demo(?:\s*:|\s*$)/i.test(trimmed)) {
		return "demo";
	}
	if (/^section\s*:/i.test(trimmed)) {
		return "section";
	}

	const firstDirective = /^_?([a-zA-Z][\w-]*)\s*:/.exec(trimmed);
	if (firstDirective && MARP_COMMENT_DIRECTIVE_NAMES.has(firstDirective[1])) {
		return "directive";
	}

	return "note";
}

const commentSpansCache = new WeakMap<Text, CommentDecorationSpan[]>();

export function findMarpComments(doc: Text): CommentDecorationSpan[] {
	const cached = commentSpansCache.get(doc);
	if (cached) {
		return cached;
	}
	const spans: CommentDecorationSpan[] = [];
	const scan = scanDocDeck(doc);
	const startLine = scan.contentLineIndex + 1;
	let fence: Fence | null = null;
	let commentStart: number | null = null;
	let commentBody = "";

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
					const body = text.slice(openIndex + 4, closeIndex);
					spans.push({
						from: line.from + openIndex,
						to: line.from + closeIndex + 3,
						kind: classifyMarpComment(body),
					});
					cursor = closeIndex + 3;
					continue;
				}
				commentStart = line.from + openIndex;
				commentBody = text.slice(openIndex + 4);
				break;
			}

			const closeIndex = text.indexOf("-->", cursor);
			if (closeIndex === -1) {
				commentBody += `\n${text}`;
				break;
			}

			commentBody += `\n${text.slice(0, closeIndex)}`;
			spans.push({
				from: commentStart,
				to: line.from + closeIndex + 3,
				kind: classifyMarpComment(commentBody),
			});
			commentStart = null;
			commentBody = "";
			cursor = closeIndex + 3;
		}
	}

	commentSpansCache.set(doc, spans);
	return spans;
}

const COMMENT_LINE_DECORATION: Record<CommentKind, Decoration> = {
	presenter: Decoration.line({ class: "cm-marp-comment-presenter" }),
	demo: Decoration.line({ class: "cm-marp-comment-demo" }),
	include: Decoration.line({ class: "cm-marp-comment-include" }),
	section: Decoration.line({ class: "cm-marp-comment-section" }),
	directive: Decoration.line({ class: "cm-marp-comment-directive" }),
	note: Decoration.line({ class: "cm-marp-speaker-note" }),
};

function buildCommentDecorations(view: EditorView): DecorationSet {
	const doc = view.state.doc;
	const spans = findMarpComments(doc);
	if (spans.length === 0) {
		return Decoration.none;
	}

	const builder = new RangeSetBuilder<Decoration>();
	const decoratedLines = new Set<number>();

	for (const { from: rangeFrom, to: rangeTo } of view.visibleRanges) {
		const visibleStartLine = doc.lineAt(rangeFrom).number;
		const visibleEndLine = doc.lineAt(rangeTo).number;

		for (const span of spans) {
			if (span.to < rangeFrom) {
				continue;
			}
			if (span.from > rangeTo) {
				break;
			}
			const startLine = doc.lineAt(span.from).number;
			const endLine = doc.lineAt(span.to).number;
			const deco = COMMENT_LINE_DECORATION[span.kind];
			const firstLine = Math.max(startLine, visibleStartLine);
			const lastLine = Math.min(endLine, visibleEndLine);

			for (let lineNumber = firstLine; lineNumber <= lastLine; lineNumber += 1) {
				if (decoratedLines.has(lineNumber)) {
					continue;
				}
				const line = doc.line(lineNumber);
				const isFullLineComment =
					(lineNumber > startLine || line.text.slice(0, span.from - line.from).trim() === "") &&
					(lineNumber < endLine || line.text.slice(span.to - line.from).trim() === "");
				if (isFullLineComment) {
					decoratedLines.add(lineNumber);
					builder.add(line.from, line.from, deco);
				}
			}
		}
	}

	return builder.finish();
}

export function commentDecorationsExtension(): Extension {
	return ViewPlugin.fromClass(
		class {
			decorations: DecorationSet;
			constructor(view: EditorView) {
				this.decorations = buildCommentDecorations(view);
			}
			update(update: ViewUpdate) {
				if (update.docChanged || update.viewportChanged) {
					this.decorations = buildCommentDecorations(update.view);
				}
			}
		},
		{
			decorations: (value) => value.decorations,
		},
	);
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
