import assert from "node:assert/strict";
import { test } from "node:test";
import { Text } from "@codemirror/state";
import { hasMarkdownIncludes } from "../../../shared/markdown-include.ts";
import { findColorMatches } from "../features/editor/color-swatches.ts";
import { findMarpDiagnostics } from "../features/editor/marp-diagnostics.ts";
import { findEditorReferenceAt } from "../features/editor/navigation-and-hover.ts";
import { findMissingAssetReferences } from "./asset-diagnostics.ts";
import { getMarkdownTheme } from "./markdown-theme.ts";
import { parseMarkdownOutline } from "./outline.ts";
import { parseSlidePresenterComments } from "./presenter-comments.ts";
import { getSlideSections } from "./slide-blocks.ts";

const spaces = " ".repeat(200_000);
const diagnose = (content: string) =>
	findMarpDiagnostics(content, {
		documentId: "a.md",
		projectFileIds: new Set(),
		themeNames: ["gaia"],
		projectThemes: [],
	});
const hover = (content: string) =>
	findEditorReferenceAt(content, content.length >> 1, "a.md", "markdown", new Set(), []);

const cases: Record<string, () => unknown> = {
	"include fences": () => hasMarkdownIncludes(`${"`".repeat(200_000)}\u2028`),
	"directive comments": () => diagnose(`<!-- theme: a${spaces}b`),
	"include comments": () => diagnose(`<!-- @include: a${spaces}b`),
	"front matter lines": () => diagnose(`---\ntheme:${spaces}\u2028a\n---\n`),
	"unknown names": () =>
		diagnose(`---\n${"a".repeat(200_000)}: b\ntheme: ${"a".repeat(200_000)}\n---`),
	"hovered comments": () => hover(`<!-- theme: a${spaces}b`),
	"hovered images": () => hover("![<img ".repeat(30_000)),
	"image tags": () =>
		findMissingAssetReferences("<img ".repeat(40_000), "a.md", "markdown", new Set()),
	"style tags": () => findColorMatches(Text.of(["<style ".repeat(30_000)]), "markdown"),
	"theme names": () => getMarkdownTheme(`---\ntheme: a${spaces}\u2028b\n---`),
	headings: () => parseMarkdownOutline(`# a${spaces}b\n# ${spaces}\u2028b`),
	"presenter comments": () => parseSlidePresenterComments([`presenter:${spaces}\u2028\nb`]),
	"section markers": () =>
		getSlideSections({ frontMatter: "", blocks: [`<!-- section: a${spaces}b`], separators: [] }),
};

for (const [name, parse] of Object.entries(cases)) {
	test(`parses long ${name} in linear time`, () => {
		const started = performance.now();
		parse();
		assert.ok(performance.now() - started < 3000);
	});
}
