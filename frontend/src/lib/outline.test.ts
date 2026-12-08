import assert from "node:assert/strict";
import test from "node:test";
import { Marp } from "@marp-team/marp-core";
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

	class TestMarp extends Marp {
		renderSlideContext(source: string) {
			const rendered = this.render(source);
			const slides = (this.lastSlideTokens ?? []) as Array<
				Array<{ type: string; map: [number, number] | null }>
			>;
			return {
				startLines: slides.map(
					(slide) => slide.find((token) => token.type === "marpit_slide_open")?.map?.[0] ?? 0,
				),
				comments: rendered.comments,
			};
		}
	}

	const slideContext = new TestMarp().renderSlideContext(markdown);

	assert.deepEqual(parseMarkdownOutline(markdown, slideContext), [
		{ level: 1, text: "Title", line: 6, presenter: "Alice" },
		{ level: 2, text: "Part 1", line: 9, presenter: "Bob" },
		{ level: 3, text: "Detail", line: 12, presenter: "Bob" },
		{ level: 2, text: "Part 2", line: 14, presenter: null },
	]);
});
