import { test } from "node:test";
import assert from "node:assert/strict";
import { findEditorReferenceAt, findThemeFileId } from "./navigation-and-hover.ts";

test("findEditorReferenceAt resolves images, includes, themes, and directives", () => {
	const content = [
		"---",
		"marp: true",
		"theme: corporate",
		"paginate: true",
		"---",
		"![bg right](images/hero.png)",
		"<!-- @include: chapters/intro.md -->",
	].join("\n");

	const files = new Set(["presentation.md", "images/hero.png", "chapters/intro.md", "brand.css"]);
	const themes = [{ id: "brand.css", css: "/* @theme corporate */\nsection {}" }];

	const themePos = content.indexOf("corporate") + 2;
	assert.deepEqual(
		findEditorReferenceAt(content, themePos, "presentation.md", "markdown", files, themes),
		{
			type: "theme",
			from: content.indexOf("corporate"),
			to: content.indexOf("corporate") + "corporate".length,
			themeName: "corporate",
			fileId: "brand.css",
		},
	);

	const directivePos = content.indexOf("paginate") + 2;
	const directiveRef = findEditorReferenceAt(
		content,
		directivePos,
		"presentation.md",
		"markdown",
		files,
		themes,
	);
	assert.equal(directiveRef?.type, "directive");
	assert.equal(directiveRef?.type === "directive" && directiveRef.name, "paginate");

	const imagePos = content.indexOf("images/hero.png") + 4;
	assert.deepEqual(
		findEditorReferenceAt(content, imagePos, "presentation.md", "markdown", files, themes),
		{
			type: "image",
			from: content.indexOf("images/hero.png"),
			to: content.indexOf("images/hero.png") + "images/hero.png".length,
			reference: "images/hero.png",
			resolvedPath: "images/hero.png",
		},
	);

	const includePos = content.indexOf("chapters/intro.md") + 3;
	assert.deepEqual(
		findEditorReferenceAt(content, includePos, "presentation.md", "markdown", files, themes),
		{
			type: "include",
			from: content.indexOf("chapters/intro.md"),
			to: content.indexOf("chapters/intro.md") + "chapters/intro.md".length,
			reference: "chapters/intro.md",
			resolvedPath: "chapters/intro.md",
			exists: true,
		},
	);
});

test("findThemeFileId falls back to filename-derived theme names", () => {
	const themes = [{ id: "themes/ocean-breeze.css", css: "section { color: navy; }" }];
	assert.equal(findThemeFileId("ocean-breeze", themes), "themes/ocean-breeze.css");
	assert.equal(findThemeFileId("default", themes), null);
});
