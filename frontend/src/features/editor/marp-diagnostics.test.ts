import { test } from "node:test";
import assert from "node:assert/strict";
import { findMarpDiagnostics } from "./marp-diagnostics.ts";

test("findMarpDiagnostics flags directive typos, unknown themes/transitions, missing marp: true, and broken includes", () => {
	const content = [
		"---",
		"theme: defualt",
		"pagniate: true",
		"---",
		"# Intro",
		"<!-- _transition: fdae 1s -->",
		"<!-- @include: missing.md -->",
		"<!-- @include: theme.css -->",
	].join("\n");

	const items = findMarpDiagnostics(content, {
		documentId: "presentation.md",
		projectFileIds: new Set(["presentation.md", "theme.css"]),
		themeNames: ["default", "gaia", "uncover"],
		projectThemes: [],
	});

	assert.equal(items.length, 6);
	assert.match(items[0].message, /Unknown theme "defualt"/);
	assert.equal(items[0].fix?.insert, "default");

	assert.match(items[1].message, /Unknown Marp directive "pagniate"/);
	assert.equal(items[1].fix?.insert, "paginate");

	assert.match(items[2].message, /without "marp: true"/);
	assert.equal(items[2].fix?.insert, "\nmarp: true");

	assert.match(items[3].message, /Unknown transition "fdae"/);
	assert.equal(items[3].fix?.insert, "fade");

	assert.match(items[4].message, /Included file not found/);
	assert.match(items[5].message, /Markdown \(\.md\) file/);
});

test("findMarpDiagnostics accepts standard frontmatter metadata, custom theme transitions, and speaker notes", () => {
	const content = [
		"---",
		"marp: true",
		'title: "Kube"',
		'author: "Alex"',
		"theme: custom",
		"transition: bounce 0.5s",
		"---",
		"<!-- presenter: Alex -->",
		"<!-- demo: Live demo -->",
		"<!-- Remember: speak slowly here -->",
		"<!-- @include: part.md -->",
	].join("\n");

	const items = findMarpDiagnostics(content, {
		documentId: "presentation.md",
		projectFileIds: new Set(["presentation.md", "part.md"]),
		themeNames: ["default", "custom"],
		projectThemes: [{ id: "custom.css", css: "@keyframes marp-transition-bounce {}" }],
	});

	assert.deepEqual(items, []);
});
