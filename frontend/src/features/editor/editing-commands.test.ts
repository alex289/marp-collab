import { test } from "node:test";
import assert from "node:assert/strict";
import { EditorSelection, EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import {
	insertSlideBreak,
	toggleInlineWrap,
	tryPasteUrlOverSelection,
	wrapSelectionAsLink,
} from "./editing-commands.ts";

function createFakeView(
	doc: string,
	selection: { anchor: number; head?: number },
	readOnly = false,
) {
	let state = EditorState.create({
		doc,
		selection: EditorSelection.single(selection.anchor, selection.head ?? selection.anchor),
		extensions: [EditorState.readOnly.of(readOnly)],
	});
	const view = {
		get state() {
			return state;
		},
		dispatch(spec: Parameters<EditorState["update"]>[0]) {
			state = state.update(spec).state;
		},
	} as unknown as EditorView;
	return view;
}

test("toggleInlineWrap wraps and unwraps bold, italic, and inline code", () => {
	const view = createFakeView("Hello world", { anchor: 6, head: 11 });
	assert.equal(toggleInlineWrap(view, "**"), true);
	assert.equal(view.state.doc.toString(), "Hello **world**");
	assert.equal(view.state.selection.main.from, 8);
	assert.equal(view.state.selection.main.to, 13);

	assert.equal(toggleInlineWrap(view, "*"), true);
	assert.equal(view.state.doc.toString(), "Hello ***world***");

	assert.equal(toggleInlineWrap(view, "*"), true);
	assert.equal(view.state.doc.toString(), "Hello **world**");

	assert.equal(toggleInlineWrap(view, "**"), true);
	assert.equal(view.state.doc.toString(), "Hello world");

	assert.equal(toggleInlineWrap(view, "`"), true);
	assert.equal(view.state.doc.toString(), "Hello `world`");
});

test("toggleInlineWrap inserts empty markers when nothing is selected", () => {
	const view = createFakeView("Hi ", { anchor: 3 });
	assert.equal(toggleInlineWrap(view, "**"), true);
	assert.equal(view.state.doc.toString(), "Hi ****");
	assert.equal(view.state.selection.main.head, 5);
});

test("wrapSelectionAsLink wraps labels and raw URLs appropriately", () => {
	const textView = createFakeView("Check docs", { anchor: 6, head: 10 });
	assert.equal(wrapSelectionAsLink(textView), true);
	assert.equal(textView.state.doc.toString(), "Check [docs](url)");
	assert.equal(
		textView.state.doc.sliceString(
			textView.state.selection.main.from,
			textView.state.selection.main.to,
		),
		"url",
	);

	const urlView = createFakeView("https://marp.app", { anchor: 0, head: 16 });
	assert.equal(wrapSelectionAsLink(urlView), true);
	assert.equal(urlView.state.doc.toString(), "[](https://marp.app)");
	assert.equal(urlView.state.selection.main.head, 1);
});

test("insertSlideBreak adds a cleanly spaced slide separator and heading", () => {
	const view = createFakeView("# First slide", { anchor: 13 });
	assert.equal(insertSlideBreak(view), true);
	assert.equal(view.state.doc.toString(), "# First slide\n\n---\n\n# ");
	assert.equal(view.state.selection.main.head, view.state.doc.length);
});

test("insertSlideBreak replaces a selection that spans lines", () => {
	const view = createFakeView("# First\nkeep drop\ndrop rest", { anchor: 13, head: 22 });
	insertSlideBreak(view);
	assert.equal(view.state.doc.toString(), "# First\nkeep \n\n---\n\n#  rest");
	assert.equal(view.state.doc.sliceString(0, view.state.selection.main.head).endsWith("# "), true);
});

test("tryPasteUrlOverSelection turns selected text into a Markdown link outside code fences", () => {
	const view = createFakeView("Visit Marp today", { anchor: 6, head: 10 });
	assert.equal(tryPasteUrlOverSelection(view, "https://marp.app"), true);
	assert.equal(view.state.doc.toString(), "Visit [Marp](https://marp.app) today");

	const codeView = createFakeView("```ts\nconst x = 1;\n```", { anchor: 12, head: 13 });
	assert.equal(tryPasteUrlOverSelection(codeView, "https://marp.app"), false);

	const readOnlyView = createFakeView("Marp", { anchor: 0, head: 4 }, true);
	assert.equal(tryPasteUrlOverSelection(readOnlyView, "https://marp.app"), false);
});
