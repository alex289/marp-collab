import {
	RangeSetBuilder,
	StateEffect,
	StateField,
	type Extension,
	type Text,
} from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin } from "@codemirror/view";
import { closesFence, getFence, scanDeck, type Fence } from "../../lib/slide-count.ts";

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

export function findMarpComments(doc: Text): CommentDecorationSpan[] {
	const spans: CommentDecorationSpan[] = [];
	const scan = scanDeck(doc.toString());
	const startLine = scan.contentLineIndex + 1;
	let fence: Fence | null = null;
	let commentStart: number | null = null;
	let commentBody = "";

	for (let lineNumber = startLine; lineNumber <= doc.lines; lineNumber += 1) {
		const line = doc.line(lineNumber);

		if (commentStart === null) {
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

		let cursor = 0;
		while (cursor < line.text.length) {
			if (commentStart === null) {
				const openIndex = line.text.indexOf("<!--", cursor);
				if (openIndex === -1) {
					break;
				}
				const closeIndex = line.text.indexOf("-->", openIndex + 4);
				if (closeIndex !== -1) {
					const body = line.text.slice(openIndex + 4, closeIndex);
					spans.push({
						from: line.from + openIndex,
						to: line.from + closeIndex + 3,
						kind: classifyMarpComment(body),
					});
					cursor = closeIndex + 3;
					continue;
				}
				commentStart = line.from + openIndex;
				commentBody = line.text.slice(openIndex + 4);
				break;
			}

			const closeIndex = line.text.indexOf("-->", cursor);
			if (closeIndex === -1) {
				commentBody += `\n${line.text}`;
				break;
			}

			commentBody += `\n${line.text.slice(0, closeIndex)}`;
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

	return spans;
}

const COMMENT_CLASS: Record<CommentKind, string> = {
	presenter: "cm-marp-comment-presenter",
	demo: "cm-marp-comment-demo",
	include: "cm-marp-comment-include",
	section: "cm-marp-comment-section",
	directive: "cm-marp-comment-directive",
	note: "cm-marp-speaker-note",
};

function buildCommentDecorations(doc: Text): DecorationSet {
	const builder = new RangeSetBuilder<Decoration>();
	const spans = findMarpComments(doc);
	const decoratedLines = new Set<number>();

	for (const span of spans) {
		const startLine = doc.lineAt(span.from).number;
		const endLine = doc.lineAt(span.to).number;
		const className = COMMENT_CLASS[span.kind];

		for (let lineNumber = startLine; lineNumber <= endLine; lineNumber += 1) {
			if (decoratedLines.has(lineNumber)) {
				continue;
			}
			const line = doc.line(lineNumber);
			const isFullLineComment =
				(lineNumber > startLine || line.text.slice(0, span.from - line.from).trim() === "") &&
				(lineNumber < endLine || line.text.slice(span.to - line.from).trim() === "");
			if (isFullLineComment) {
				decoratedLines.add(lineNumber);
				builder.add(line.from, line.from, Decoration.line({ class: className }));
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
				this.decorations = buildCommentDecorations(view.state.doc);
			}
			update(update: { docChanged: boolean; state: { doc: Text } }) {
				if (update.docChanged) {
					this.decorations = buildCommentDecorations(update.state.doc);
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
	const scan = scanDeck(doc.toString());
	const cursorLine = doc.lineAt(cursorPos).number;

	if (scan.contentLineIndex > 0 && cursorLine <= scan.contentLineIndex) {
		return { startLine: 1, endLine: scan.contentLineIndex };
	}

	let startLine = scan.contentLineIndex + 1;
	let endLine = doc.lines;

	for (const divider of scan.dividers) {
		const dividerLine = divider.lineIndex + 1;
		if (dividerLine <= cursorLine) {
			startLine = dividerLine;
		} else {
			endLine = dividerLine - 1;
			break;
		}
	}

	return { startLine, endLine };
}

function buildFocusDimmingDecorations(doc: Text, cursorPos: number): DecorationSet {
	const { startLine, endLine } = getActiveSlideLineRange(doc, cursorPos);
	const builder = new RangeSetBuilder<Decoration>();
	const dimmed = Decoration.line({ class: "cm-slide-dimmed" });

	for (let lineNumber = 1; lineNumber <= doc.lines; lineNumber += 1) {
		if (lineNumber < startLine || lineNumber > endLine) {
			const line = doc.line(lineNumber);
			builder.add(line.from, line.from, dimmed);
		}
	}

	return builder.finish();
}

export function focusSlideDimmingExtension(): Extension {
	return StateField.define<{ enabled: boolean; decorations: DecorationSet }>({
		create: () => ({ enabled: false, decorations: Decoration.none }),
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
				return toggled ? { enabled: false, decorations: Decoration.none } : value;
			}

			if (toggled || transaction.docChanged || transaction.selection) {
				return {
					enabled: true,
					decorations: buildFocusDimmingDecorations(
						transaction.newDoc,
						transaction.newSelection.main.head,
					),
				};
			}

			return value;
		},
		provide: (field) => EditorView.decorations.from(field, (value) => value.decorations),
	});
}
