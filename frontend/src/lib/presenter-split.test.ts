import assert from "node:assert/strict";
import test from "node:test";
import { createMarpRenderer } from "./marp.ts";
import {
	estimateSlides,
	getPresenterCandidates,
	splitSlides,
	type SlideContent,
} from "./presenter-split.ts";

const words = (count: number) => Array(count).fill("word").join(" ");
const slides = (...seconds: number[]) =>
	seconds.map((value) => ({ seconds: value, isTitle: false }));
const ranges = (parts: ReturnType<typeof splitSlides>) =>
	parts?.map(({ start, end }) => [start, end]);

function render(...bodies: string[]) {
	return createMarpRenderer("p").render(bodies.join("\n\n---\n\n"), "deck.md", 0);
}

function estimate(...bodies: string[]) {
	const { slideContents, comments } = render(...bodies);
	return estimateSlides(slideContents, comments);
}

test("reads visible slide content without headers, comments and backgrounds", () => {
	const { slideContents } = render(
		"<!-- header: Company -->\n\n# Plan **B**\n\nText `code` <!-- a note --> end\n\n![bg](bg.png)",
		"## Chart\n\n![](chart.png)",
		"## Flow\n\n```mermaid\ngraph LR\n  A --> B\n```",
		'<!-- _class: title-page -->\n\n<div class="title">Hello</div>',
	);

	assert.deepEqual(slideContents, [
		{ headings: ["Plan B"], body: "Text code  end", hasMedia: false, hasTitleClass: false },
		{ headings: ["Chart"], body: "", hasMedia: true, hasTitleClass: false },
		{ headings: ["Flow"], body: "", hasMedia: true, hasTitleClass: false },
		{ headings: [], body: "Hello", hasMedia: false, hasTitleClass: true },
	] satisfies SlideContent[]);
});

test("counts opening and title slides less than content slides", () => {
	const [opening, chapter, titlePage, content, chart] = estimate(
		`# Welcome\n\n${words(40)}`,
		"# Chapter\n\n## Subtitle",
		"<!-- _class: title-page -->\n\nJane Doe, 2026",
		"# Topic\n\n- One\n- Two",
		"# Chart\n\n![](chart.png)",
	);

	for (const title of [opening, chapter, titlePage]) {
		assert.deepEqual(title, { seconds: 15, isTitle: true });
	}
	for (const slide of [content, chart]) {
		assert.equal(slide.isTitle, false);
		assert.ok(slide.seconds >= 30);
	}
});

test("counts demos more, with a marker or a demo heading", () => {
	const [, content, marked, untitled, heading, prefixed, unrelated] = estimate(
		"# Start",
		"# Topic\n\nText",
		"# Login\n\n<!-- demo: Show the login -->",
		"<!-- demo -->\n\n# Login",
		"# Live-Demo",
		"# 6. Demo: Login",
		"# Demokratie\n\nText",
	);

	for (const demo of [marked, untitled, heading, prefixed]) {
		assert.equal(demo.isTitle, false);
		assert.ok(demo.seconds >= 180 + 30, String(demo.seconds));
	}
	assert.ok(content.seconds < 60);
	assert.ok(unrelated.seconds < 60);
});

test("uses speaker notes as speaking time, also on title slides", () => {
	const [opening, scripted, keywords] = estimate(
		`# Start\n\n<!-- ${words(130)} -->`,
		`<!-- presenter: Ada -->\n\n# Topic\n\nText\n\n<!-- ${words(260)} -->`,
		"# Topic\n\nText\n\n<!-- mention costs -->",
	);

	assert.equal(opening.seconds, 60);
	assert.equal(scripted.seconds, 120);
	assert.ok(keywords.seconds > 30 && keywords.seconds < 35);
});

test("splits slides into consecutive runs by speaking time", () => {
	assert.deepEqual(ranges(splitSlides(slides(60, 60, 60, 60), [1, 1])), [
		[0, 2],
		[2, 4],
	]);
	// The demo outweighs the other slides.
	assert.deepEqual(ranges(splitSlides(slides(30, 30, 30, 30, 210), [1, 1])), [
		[0, 4],
		[4, 5],
	]);
});

test("follows the presenters' shares and order", () => {
	const deck = slides(60, 60, 60, 60, 60, 60);

	assert.deepEqual(ranges(splitSlides(deck, [100, 50])), [
		[0, 4],
		[4, 6],
	]);
	assert.deepEqual(ranges(splitSlides(deck, [50, 100])), [
		[0, 2],
		[2, 6],
	]);
});

test("gives every presenter a slide or reports that there are too few", () => {
	assert.deepEqual(ranges(splitSlides(slides(600, 10, 10), [1, 1, 1])), [
		[0, 1],
		[1, 2],
		[2, 3],
	]);
	assert.equal(splitSlides(slides(60), [1, 1]), null);
	assert.equal(splitSlides(slides(60), []), null);
});

test("does not hand over between a title slide and the slides it introduces", () => {
	const deck = [...slides(60, 60), { seconds: 15, isTitle: true }, ...slides(60, 45)];

	assert.deepEqual(ranges(splitSlides(deck, [1, 1])), [
		[0, 2],
		[2, 5],
	]);
});

test("suggests the presenters in the deck, or everyone in the project", () => {
	const users = [
		{ name: "Ada", image: "https://example.com/ada.png" },
		{ name: "Bob", image: null },
		{ name: "ada", image: null },
	];

	assert.deepEqual(getPresenterCandidates([["presenter: Eve"], [], ["presenter: ada"]], users), [
		{ name: "Eve", image: null, included: true },
		{ name: "ada", image: "https://example.com/ada.png", included: true },
		{ name: "Bob", image: null, included: false },
	]);
	assert.deepEqual(
		getPresenterCandidates([["presenter: Name"]], users).map(({ name, included }) => [
			name,
			included,
		]),
		[
			["Ada", true],
			["Bob", true],
		],
	);
});
