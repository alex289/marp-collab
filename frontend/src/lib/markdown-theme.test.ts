import assert from "node:assert/strict";
import { test } from "node:test";
import * as Y from "yjs";
import { applyThemeToYText, getMarkdownTheme } from "./markdown-theme.ts";

function withTheme(markdown: string, theme: string) {
	const text = new Y.Doc().getText("content");
	text.insert(0, markdown);
	applyThemeToYText(text, theme);
	return text.toJSON();
}

test("reads and sets the theme in any front matter", () => {
	const cases = [
		["# A", null, "---\nmarp: true\ntheme: gaia\n---\n\n# A"],
		["---\n---\n# A\n\n---\n", null, "---\ntheme: gaia\n---\n# A\n\n---\n"],
		["---\nmarp: true\n---\n", null, "---\nmarp: true\ntheme: gaia\n---\n"],
		["---\ntheme:\nsize: 4:3\n---\n", null, "---\ntheme: gaia\nsize: 4:3\n---\n"],
		["---\ntheme:  a \nsize: 4:3\n---", "a", "---\ntheme: gaia\nsize: 4:3\n---"],
		["---\r\ntheme: a\r\n---\r\n", "a", "---\r\ntheme: gaia\r\n---\r\n"],
	] as const;
	for (const [markdown, theme, expected] of cases) {
		assert.equal(getMarkdownTheme(markdown), theme, markdown);
		assert.equal(withTheme(markdown, "gaia"), expected);
	}
});

test("keeps concurrent edits to other front matter lines", () => {
	const local = new Y.Doc();
	local.getText("content").insert(0, "---\ntheme: a\ntitle: Old\n---\n");
	const remote = new Y.Doc();
	Y.applyUpdate(remote, Y.encodeStateAsUpdate(local));

	applyThemeToYText(local.getText("content"), "gaia");
	remote.getText("content").insert("---\ntheme: a\ntitle: Old".length, "er");
	Y.applyUpdate(local, Y.encodeStateAsUpdate(remote));

	assert.equal(local.getText("content").toJSON(), "---\ntheme: gaia\ntitle: Older\n---\n");
});
