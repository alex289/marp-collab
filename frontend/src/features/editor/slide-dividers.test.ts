import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { EditorState } from "@codemirror/state";
import { setSlideStarts, slideDividers, slideDividersMatch } from "./slide-dividers.ts";

describe("slideDividersMatch", () => {
	test("detects renumbered slide labels when headingDivider or *** adds a slide before ---", () => {
		const initialDoc = ["---", "headingDivider: 2", "---", "# Slide 1", "---", "# Slide 2"].join(
			"\n",
		);
		let state = EditorState.create({ doc: initialDoc, extensions: [slideDividers] });
		state = state.update({ effects: setSlideStarts.of([0, 4]) }).state;
		assert.equal(slideDividersMatch(state, [0, 4]), true);

		// Inserting a level-2 heading adds a new slide before the existing `---` divider,
		// shifting its label from Slide 2 to Slide 3.
		const insertPos = state.doc.line(4).to;
		state = state.update({ changes: { from: insertPos, insert: "\n## Inserted" } }).state;
		assert.equal(slideDividersMatch(state, [0, 4, 5]), false);

		state = state.update({ effects: setSlideStarts.of([0, 4, 5]) }).state;
		assert.equal(slideDividersMatch(state, [0, 4, 5]), true);
	});

	test("detects cleared decorations after a whole-document format replacement", () => {
		const doc = ["# Slide 1", "* a", "---", "# Slide 2"].join("\n");
		let state = EditorState.create({ doc, extensions: [slideDividers] });
		state = state.update({ effects: setSlideStarts.of([0, 2]) }).state;
		assert.equal(slideDividersMatch(state, [0, 2]), true);

		const formatted = ["# Slide 1", "- a", "---", "# Slide 2"].join("\n");
		state = state.update({
			changes: { from: 0, to: state.doc.length, insert: formatted },
		}).state;
		assert.equal(slideDividersMatch(state, [0, 2]), false);
	});
});
