import { test } from "node:test";
import assert from "node:assert/strict";
import { Text } from "@codemirror/state";
import { getSlideFoldRange } from "./slide-folding.ts";

test("getSlideFoldRange folds from a slide divider through the last content line of that slide", () => {
	const doc = Text.of([
		"---",
		"marp: true",
		"---",
		"# Slide 1",
		"",
		"---",
		"",
		"# Slide 2",
		"Body line",
		"",
		"---",
		"# Slide 3",
	]);

	// Frontmatter markers are handled by YAML folding, not slide folding.
	assert.equal(getSlideFoldRange(doc, doc.line(1).from), null);
	assert.equal(getSlideFoldRange(doc, doc.line(3).from), null);

	const secondSlide = getSlideFoldRange(doc, doc.line(6).from);
	assert.deepEqual(secondSlide, {
		from: doc.line(6).to,
		to: doc.line(9).to,
	});

	const thirdSlide = getSlideFoldRange(doc, doc.line(11).from);
	assert.deepEqual(thirdSlide, {
		from: doc.line(11).to,
		to: doc.line(12).to,
	});
});

test("getSlideFoldRange ignores dividers inside fenced code blocks and empty trailing slides", () => {
	const doc = Text.of(["```md", "---", "not a slide", "```", "", "---", ""]);
	assert.equal(getSlideFoldRange(doc, doc.line(2).from), null);
	assert.equal(getSlideFoldRange(doc, doc.line(6).from), null);
});
