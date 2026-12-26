import { EditorSelection, Prec, type Extension } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { closesFence, getFence, type Fence } from "../../lib/slide-count.ts";

const HTTP_URL_REGEX = /^https?:\/\/[^\s<>]+$/i;

function isInsideFencedCodeOrFrontmatter(docText: string, pos: number): boolean {
	const lines = docText.split("\n");
	let offset = 0;
	let inFrontmatter = lines[0]?.trim() === "---";
	let fence: Fence | null = null;

	for (let index = 0; index < lines.length; index += 1) {
		const line = lines[index];
		const lineEnd = offset + line.length;

		if (inFrontmatter) {
			if (index > 0 && (line.trim() === "---" || line.trim() === "...")) {
				if (pos <= lineEnd) {
					return true;
				}
				inFrontmatter = false;
			} else if (pos <= lineEnd) {
				return true;
			}
			offset = lineEnd + 1;
			continue;
		}

		if (fence) {
			if (pos <= lineEnd) {
				return true;
			}
			if (closesFence(line, fence)) {
				fence = null;
			}
			offset = lineEnd + 1;
			continue;
		}

		const nextFence = getFence(line);
		if (nextFence) {
			if (pos <= lineEnd) {
				return true;
			}
			fence = nextFence;
		} else if (pos <= lineEnd) {
			return false;
		}

		offset = lineEnd + 1;
	}

	return inFrontmatter || fence !== null;
}

function hasOuterMarker(docText: string, from: number, to: number, marker: string): boolean {
	const len = marker.length;
	if (from < len || to + len > docText.length) {
		return false;
	}
	if (docText.slice(from - len, from) !== marker || docText.slice(to, to + len) !== marker) {
		return false;
	}
	// Avoid treating **bold** as already wrapped in *italic*.
	if (marker === "*") {
		const before = docText[from - 2];
		const after = docText[to + 1];
		if (before === "*" && after === "*") {
			const before3 = docText[from - 3];
			const after3 = docText[to + 2];
			return before3 === "*" && after3 === "*";
		}
	}
	return true;
}

export function toggleInlineWrap(view: EditorView, marker: string): boolean {
	if (view.state.readOnly) {
		return false;
	}

	const docText = view.state.doc.toString();
	const len = marker.length;

	const transaction = view.state.changeByRange((range) => {
		const selected = docText.slice(range.from, range.to);

		if (hasOuterMarker(docText, range.from, range.to, marker)) {
			return {
				changes: [
					{ from: range.from - len, to: range.from, insert: "" },
					{ from: range.to, to: range.to + len, insert: "" },
				],
				range: EditorSelection.range(range.from - len, range.to - len),
			};
		}

		if (
			range.from !== range.to &&
			selected.length >= len * 2 &&
			selected.startsWith(marker) &&
			selected.endsWith(marker) &&
			(marker !== "*" || !selected.startsWith("**") || selected.startsWith("***"))
		) {
			return {
				changes: {
					from: range.from,
					to: range.to,
					insert: selected.slice(len, selected.length - len),
				},
				range: EditorSelection.range(range.from, range.to - len * 2),
			};
		}

		return {
			changes: { from: range.from, to: range.to, insert: `${marker}${selected}${marker}` },
			range: EditorSelection.range(range.from + len, range.to + len),
		};
	});

	view.dispatch(transaction);
	return true;
}

export function wrapSelectionAsLink(view: EditorView): boolean {
	if (view.state.readOnly) {
		return false;
	}

	const docText = view.state.doc.toString();
	const transaction = view.state.changeByRange((range) => {
		const selected = docText.slice(range.from, range.to);
		if (HTTP_URL_REGEX.test(selected.trim())) {
			const url = selected.trim();
			return {
				changes: { from: range.from, to: range.to, insert: `[](${url})` },
				range: EditorSelection.cursor(range.from + 1),
			};
		}

		const label = selected || "text";
		const insert = `[${label}](url)`;
		const urlStart = range.from + label.length + 3;
		return {
			changes: { from: range.from, to: range.to, insert },
			range: EditorSelection.range(urlStart, urlStart + 3),
		};
	});

	view.dispatch(transaction);
	return true;
}

export function insertSlideBreak(view: EditorView): boolean {
	if (view.state.readOnly) {
		return false;
	}

	const { doc, selection } = view.state;
	const head = selection.main.to;
	const line = doc.lineAt(head);
	const beforeOnLine = doc.sliceString(line.from, head);
	const prevLine = line.number > 1 ? doc.line(line.number - 1).text : "";

	let prefix = "\n\n";
	if (beforeOnLine.trim() === "") {
		prefix = line.number === 1 || prevLine.trim() === "" ? "" : "\n";
	}

	const insert = `${prefix}---\n\n# `;
	const cursor = head + insert.length;
	view.dispatch({
		changes: { from: selection.main.from, to: head, insert },
		selection: EditorSelection.cursor(cursor),
		scrollIntoView: true,
	});
	return true;
}

export function tryPasteUrlOverSelection(view: EditorView, pastedText: string): boolean {
	if (view.state.readOnly) {
		return false;
	}

	const url = pastedText.trim();
	if (!HTTP_URL_REGEX.test(url)) {
		return false;
	}

	const range = view.state.selection.main;
	if (range.empty) {
		return false;
	}

	const docText = view.state.doc.toString();
	const selected = docText.slice(range.from, range.to);
	if (
		selected.includes("\n") ||
		HTTP_URL_REGEX.test(selected.trim()) ||
		isInsideFencedCodeOrFrontmatter(docText, range.from)
	) {
		return false;
	}

	const insert = `[${selected}](${url})`;
	view.dispatch({
		changes: { from: range.from, to: range.to, insert },
		selection: EditorSelection.cursor(range.from + insert.length),
		scrollIntoView: true,
	});
	return true;
}

export function markdownEditingExtensions(): Extension[] {
	return [
		Prec.high(
			keymap.of([
				{ key: "Mod-b", run: (view) => toggleInlineWrap(view, "**") },
				{ key: "Mod-i", run: (view) => toggleInlineWrap(view, "*") },
				{ key: "Mod-e", run: (view) => toggleInlineWrap(view, "`") },
				{ key: "Mod-Shift-k", run: wrapSelectionAsLink },
				{ key: "Mod-Enter", run: insertSlideBreak },
			]),
		),
		EditorView.domEventHandlers({
			paste(event, view) {
				if (view.state.readOnly) {
					return false;
				}
				const files = event.clipboardData?.files;
				if (files && files.length > 0) {
					return false;
				}
				const text = event.clipboardData?.getData("text/plain") ?? "";
				if (!tryPasteUrlOverSelection(view, text)) {
					return false;
				}
				event.preventDefault();
				return true;
			},
		}),
	];
}
