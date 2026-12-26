import { test } from "node:test";
import assert from "node:assert/strict";
import { Text } from "@codemirror/state";
import { findColorMatches, toPickerHex } from "./color-swatches.ts";

test("findColorMatches finds colors in frontmatter, Marp comments, inline styles, and CSS", () => {
	const md = Text.of([
		"---",
		"marp: true",
		"backgroundColor: #0f172a",
		"color: rgb(248, 250, 252)",
		"---",
		"# Heading #fff should be ignored",
		"<!-- _backgroundColor: #1e293b -->",
		'<span style="color: #38bdf8">Accent</span>',
		"```css",
		"body { color: #ff0000; }",
		"```",
	]);

	const mdColors = findColorMatches(md, "markdown").map((match) => match.value);
	assert.deepEqual(mdColors, ["#0f172a", "rgb(248, 250, 252)", "#1e293b", "#38bdf8"]);

	const css = Text.of([
		"/* @theme custom #123456 */",
		"section {",
		"  color: #abc;",
		"  background: oklch(0.7 0.15 240);",
		"}",
	]);
	const cssColors = findColorMatches(css, "css").map((match) => match.value);
	assert.deepEqual(cssColors, ["#abc", "oklch(0.7 0.15 240)"]);
});

test("toPickerHex normalizes shorthand hex and rgb values", () => {
	assert.equal(toPickerHex("#0Af"), "#00aaff");
	assert.equal(toPickerHex("#1E293B80"), "#1e293b");
	assert.equal(toPickerHex("rgb(14, 165, 233)"), "#0ea5e9");
});
