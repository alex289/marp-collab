import { test } from "node:test";
import assert from "node:assert/strict";
import { Text } from "@codemirror/state";
import {
	classifyMarpComment,
	findMarpComments,
	getActiveSlideLineRange,
} from "./comment-decorations.ts";

test("classifyMarpComment distinguishes Marp Collab markers, directives, and speaker notes", () => {
	assert.equal(classifyMarpComment(" @include: chapters/intro.md "), "include");
	assert.equal(classifyMarpComment(" presenter: Ada Lovelace "), "presenter");
	assert.equal(classifyMarpComment(" demo: Login flow "), "demo");
	assert.equal(classifyMarpComment(" demo "), "demo");
	assert.equal(classifyMarpComment(" section: Architecture "), "section");
	assert.equal(classifyMarpComment(" _class: lead "), "directive");
	assert.equal(classifyMarpComment(" transition: fade 1s "), "directive");
	assert.equal(classifyMarpComment(" Remind everyone about the Q3 launch "), "note");
});

test("findMarpComments handles multi-line speaker notes and skips fenced code blocks", () => {
	const doc = Text.of([
		"---",
		"marp: true",
		"---",
		"<!-- presenter: Alex -->",
		"```html",
		"<!-- ignored inside fence -->",
		"```",
		"<!--",
		"Multi-line speaker note",
		"-->",
	]);

	const spans = findMarpComments(doc);
	assert.equal(spans.length, 2);
	assert.equal(spans[0].kind, "presenter");
	assert.equal(spans[1].kind, "note");
	assert.equal(doc.lineAt(spans[1].from).number, 8);
	assert.equal(doc.lineAt(spans[1].to).number, 10);
});

test("getActiveSlideLineRange returns frontmatter or active slide bounds", () => {
	const doc = Text.of([
		"---",
		"marp: true",
		"---",
		"# Slide 1",
		"Intro",
		"---",
		"# Slide 2",
		"Body",
		"---",
		"# Slide 3",
	]);

	assert.deepEqual(getActiveSlideLineRange(doc, doc.line(2).from), { startLine: 1, endLine: 3 });
	assert.deepEqual(getActiveSlideLineRange(doc, doc.line(4).from), { startLine: 4, endLine: 5 });
	assert.deepEqual(getActiveSlideLineRange(doc, doc.line(7).from), { startLine: 6, endLine: 8 });
	assert.deepEqual(getActiveSlideLineRange(doc, doc.line(10).from), { startLine: 9, endLine: 10 });
});
