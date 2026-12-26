import assert from "node:assert/strict";
import test from "node:test";
import { expandMarkdownIncludes } from "../../../shared/markdown-include.ts";
import { SourceMappedMarp } from "./marp.ts";
import { parseMarkdownOutline } from "./outline.ts";

test("extracts headings and skips fenced code and closed YAML front matter", () => {
	const markdown = [
		"---",
		"marp: true",
		"# YAML comment, not a heading",
		"---",
		"",
		"# Introduction",
		"",
		"```md",
		"# Ignored heading",
		"```",
		"",
		"## Background ##",
	].join("\n");

	assert.deepEqual(parseMarkdownOutline(markdown), [
		{ level: 1, text: "Introduction", line: 6, presenter: null },
		{ level: 2, text: "Background", line: 12, presenter: null },
	]);
});

test("keeps headings when a leading divider has no closing front matter", () => {
	const markdown = "---\n\n# Heading";

	assert.deepEqual(parseMarkdownOutline(markdown), [
		{ level: 1, text: "Heading", line: 3, presenter: null },
	]);
});

test("associates each heading with its slide presenter without inheriting across slides", () => {
	const markdown = [
		"---",
		"marp: true",
		"---",
		"",
		"<!-- presenter: Alice -->",
		"",
		"# Opening",
		"",
		"## Agenda",
		"",
		"---",
		"",
		"# Live Demo",
		"",
		"<!-- presenter: Bob -->",
		"<!-- presenter: Carol -->",
		"",
		"---",
		"",
		"# Q&A",
	].join("\n");

	assert.deepEqual(parseMarkdownOutline(markdown), [
		{ level: 1, text: "Opening", line: 7, presenter: "Alice" },
		{ level: 2, text: "Agenda", line: 9, presenter: "Alice" },
		{ level: 1, text: "Live Demo", line: 13, presenter: "Bob" },
		{ level: 1, text: "Q&A", line: 20, presenter: null },
	]);
});

test("ignores presenter comments in code and non-divider hyphens in fallback parsing", () => {
	const markdown = [
		"Use `<!-- presenter: Inline -->` or `unmatched backtick",
		"",
		"```html",
		"<!-- presenter: Fenced -->",
		"---",
		"```",
		"",
		"<!-- presenter: Alice -->",
		"",
		"# Slide 1",
		"",
		"Setext heading",
		"---",
		"",
		"<!--",
		"---",
		"-->",
		"",
		"## Still Slide 1",
		"",
		"<!-- note -->",
		"---",
		"",
		"# Slide 2",
		"",
		"* * *",
		"",
		"<!-- presenter: Bob -->",
		"# Slide 3",
	].join("\n");

	assert.deepEqual(parseMarkdownOutline(markdown), [
		{ level: 1, text: "Slide 1", line: 10, presenter: "Alice" },
		{ level: 2, text: "Still Slide 1", line: 19, presenter: "Alice" },
		{ level: 1, text: "Slide 2", line: 24, presenter: null },
		{ level: 1, text: "Slide 3", line: 29, presenter: "Bob" },
	]);
});

test("splits slides on dividers directly after lists, blockquotes, and tables and ignores indented code comments", () => {
	const markdown = [
		"    <!-- presenter: IndentedCode -->",
		"\t<!-- presenter: TabCode -->",
		"",
		"<!-- presenter: Alice -->",
		"- one",
		"- two",
		"---",
		"# After list",
		"",
		"<!-- presenter: Bob -->",
		"> quote",
		"---",
		"# After quote",
		"",
		"<!-- presenter: Carol -->",
		"| a | b |",
		"| - | - |",
		"| 1 | 2 |",
		"---",
		"# After table",
		"",
		"---",
		"- item",
		"    <!-- presenter: ListPresenter -->",
		"",
		"# In list slide",
	].join("\n");

	const expected = [
		{ level: 1, text: "After list", line: 8, presenter: "Bob" },
		{ level: 1, text: "After quote", line: 13, presenter: "Carol" },
		{ level: 1, text: "After table", line: 20, presenter: null },
		{ level: 1, text: "In list slide", line: 26, presenter: "ListPresenter" },
	];

	assert.deepEqual(parseMarkdownOutline(markdown), expected);
	const rendered = new SourceMappedMarp().renderWithSourceMap(markdown);
	assert.deepEqual(
		parseMarkdownOutline(markdown, {
			startLines: rendered.slideSource.startLines,
			comments: rendered.comments,
		}),
		expected,
	);
});

test("keeps headings visible while an HTML comment is still unclosed", () => {
	const markdown = [
		"<!-- presenter: Alice -->",
		"# First",
		"",
		"<!-- typing a note",
		"",
		"---",
		"",
		"# Second",
	].join("\n");

	assert.deepEqual(parseMarkdownOutline(markdown), [
		{ level: 1, text: "First", line: 2, presenter: "Alice" },
		{ level: 1, text: "Second", line: 8, presenter: null },
	]);
});

test("uses Marp slide boundaries for headingDivider decks when slideContext is provided", () => {
	const markdown = [
		"---",
		"marp: true",
		"headingDivider: 2",
		"---",
		"",
		"# Title",
		"<!-- presenter: Alice -->",
		"",
		"## Part 1",
		"<!-- presenter: Bob -->",
		"",
		"### Detail",
		"",
		"## Part 2",
	].join("\n");

	const rendered = new SourceMappedMarp().renderWithSourceMap(markdown);

	assert.deepEqual(
		parseMarkdownOutline(markdown, {
			startLines: rendered.slideSource.startLines,
			comments: rendered.comments,
		}),
		[
			{ level: 1, text: "Title", line: 6, presenter: "Alice" },
			{ level: 2, text: "Part 1", line: 9, presenter: "Bob" },
			{ level: 3, text: "Detail", line: 12, presenter: "Bob" },
			{ level: 2, text: "Part 2", line: 14, presenter: null },
		],
	);
});

test("maps expanded @include slides back to source outline headings via sourceLines", async () => {
	const mainMarkdown = [
		"<!-- presenter: Alice -->",
		"# Intro",
		"",
		"<!-- @include: part.md -->",
		"",
		"# After include",
		"<!-- presenter: Bob -->",
	].join("\n");

	let sourceLines: number[] = [];
	const expanded = await expandMarkdownIncludes(
		mainMarkdown,
		"presentation.md",
		(fileId) =>
			Promise.resolve(
				fileId === "part.md" ? "# Included slide 1\n\n---\n\nIncluded slide 2" : undefined,
			),
		(lines) => {
			sourceLines = lines;
		},
	);
	const rendered = new SourceMappedMarp().renderWithSourceMap(expanded);

	assert.deepEqual(
		parseMarkdownOutline(mainMarkdown, {
			startLines: rendered.slideSource.startLines,
			comments: rendered.comments,
			sourceLines,
		}),
		[
			{ level: 1, text: "Intro", line: 2, presenter: "Alice" },
			{ level: 1, text: "After include", line: 6, presenter: "Bob" },
		],
	);
});

test("removes only closing heading hashes that follow whitespace", () => {
	assert.deepEqual(
		parseMarkdownOutline("# A ##  \n\n# C#\n\n# #\n\n# B ## x").map((item) => item.text),
		["A", "C#", "#", "B ## x"],
	);
});
