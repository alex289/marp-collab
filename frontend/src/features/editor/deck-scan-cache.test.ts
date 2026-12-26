import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Text } from "@codemirror/state";
import { scanDeck } from "../../lib/slide-count.ts";
import { countWordsInDoc, findDividerPosition, scanDocDeck } from "./deck-scan-cache.ts";

describe("scanDocDeck", () => {
	test("handles single-line divider and empty documents without throwing", () => {
		for (const source of ["", "---", "  ---  ", "# Only heading"]) {
			const doc = Text.of(source.split("\n"));
			const actual = scanDocDeck(doc);
			const expected = scanDeck(source);
			assert.equal(actual.lineCount, expected.lineCount);
			assert.equal(actual.contentLineIndex, expected.contentLineIndex);
			assert.deepEqual(
				actual.dividerLineIndices,
				expected.dividers.map((d) => d.lineIndex),
			);
		}
	});

	test("matches scanDeck across frontmatter, fences, and multiple dividers", () => {
		const source = [
			"---",
			"marp: true",
			"---",
			"# Slide 1",
			"```md",
			"---",
			"```",
			"---",
			"# Slide 2",
			"---",
			"# Slide 3",
		].join("\n");
		const doc = Text.of(source.split("\n"));
		const scan = scanDocDeck(doc);
		assert.equal(scan.contentLineIndex, 3);
		assert.deepEqual(scan.dividerLineIndices, [7, 9]);
		assert.equal(findDividerPosition(scan.dividerLineIndices, 7), 0);
		assert.equal(findDividerPosition(scan.dividerLineIndices, 9), 1);
		assert.equal(findDividerPosition(scan.dividerLineIndices, 5), -1);
		assert.equal(countWordsInDoc(doc), source.trim().split(/\s+/).length);
	});
});
