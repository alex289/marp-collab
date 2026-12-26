import assert from "node:assert/strict";
import { test } from "node:test";
import { ChangeSet, Text } from "@codemirror/state";
import { computeTextChanges } from "./text-changes.ts";

function apply(current: string, next: string) {
	const changes = computeTextChanges(current, next);
	const result = ChangeSet.of(changes, current.length).apply(Text.of(current.split("\n")));
	assert.equal(result.toString(), next);
	return changes;
}

test("leaves unchanged lines alone when formatting several places", () => {
	const changes = apply("# A\n\n* one\n\nkeep me\n\n* two\n", "# A\n\n- one\n\nkeep me\n\n- two\n");

	assert.deepEqual(changes, [
		{ from: 5, to: 6, insert: "-" },
		{ from: 21, to: 22, insert: "-" },
	]);
});

test("handles moved, repeated, added and removed lines", () => {
	const texts = [
		"",
		"a",
		"a\n",
		"a\nb\nc\n",
		"c\nb\na",
		"x\nx\na\nx\nb",
		"b\n\n\na\n\nx\n",
		"😀\n😃",
	];
	for (const current of texts) {
		for (const next of texts) {
			apply(current, next);
		}
	}
});
