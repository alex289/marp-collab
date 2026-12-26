import assert from "node:assert/strict";
import test from "node:test";
import {
	CompletionContext,
	type CompletionResult,
	type CompletionSource,
} from "@codemirror/autocomplete";
import { css, cssCompletionSource } from "@codemirror/lang-css";
import { EditorState } from "@codemirror/state";
import type { DeckFile } from "../../lib/types.ts";
import {
	createEditorCompletionSource,
	extractThemeClassNames,
	type EditorCompletionConfig,
	type TailwindCatalog,
} from "./completions.ts";
import { marpMarkdown } from "./language.ts";

const files: DeckFile[] = [
	{ id: "decks/talk.md", label: "talk.md", type: "markdown" },
	{ id: "decks/images/portrait.png", label: "portrait.png", type: "asset" },
	{ id: "shared/logo.svg", label: "logo.svg", type: "asset" },
	{ id: "theme/fonts/inter.woff2", label: "inter.woff2", type: "asset" },
	{ id: "theme/theme.css", label: "theme.css", type: "markdown" },
];

const markdownConfig: EditorCompletionConfig = {
	fileKind: "markdown",
	currentFileId: "decks/talk.md",
	files,
	themeNames: ["default", "gaia", "whs"],
	projectThemes: [
		{
			id: "theme/theme.css",
			css: "section.title-page, section.invert { color: white; }\n.card:hover { color: red; }",
		},
	],
};

function complete(
	doc: string,
	config: EditorCompletionConfig = markdownConfig,
	explicit = false,
): CompletionResult | null {
	const state = EditorState.create({ doc });
	const result = createEditorCompletionSource(() => config)(
		new CompletionContext(state, doc.length, explicit),
	);
	assert.ok(!(result instanceof Promise));
	return result;
}

test("completes Marp directive names in YAML frontmatter", () => {
	const result = complete("---\npa");
	assert.ok(result);
	assert.equal(result.from, 4);
	assert.equal(result.options.find((option) => option.label === "paginate")?.apply, "paginate: ");
});

test("keeps spot directives out of frontmatter suggestions", () => {
	const result = complete("---\n", markdownConfig, true);
	assert.ok(result);
	assert.ok(result.options.some((option) => option.label === "backgroundColor"));
	assert.ok(!result.options.some((option) => option.label.startsWith("_")));
	assert.equal(complete("---\n_backgroundColor: wh"), null);
});

test("limits HTML comment directive suggestions to local and spot directives", () => {
	const result = complete("<!-- ", markdownConfig, true);
	assert.ok(result);
	assert.ok(result.options.some((option) => option.label === "backgroundColor"));
	assert.ok(result.options.some((option) => option.label === "_backgroundColor"));
	assert.ok(!result.options.some((option) => option.label === "theme"));
	assert.ok(!result.options.some((option) => option.label === "size"));
	assert.equal(complete("<!-- theme: wh"), null);
});

test("offers MarpCollab comments next to slide directives", () => {
	const result = complete("<!-- ", markdownConfig, true);
	assert.ok(result);
	for (const [label, apply] of [
		["@include", "@include: "],
		["presenter", "presenter: "],
		["demo", "demo: "],
	]) {
		assert.equal(result.options.find((option) => option.label === label)?.apply, apply);
	}
	assert.equal(complete("<!-- @inc")?.from, 5);
	assert.ok(!complete("---\n", markdownConfig, true)?.options.some((o) => o.label === "demo"));
});

test("completes Markdown files in include comments", () => {
	const config = {
		...markdownConfig,
		files: [
			...files,
			{ id: "decks/chapters/intro.md", label: "intro.md", type: "markdown" as const },
		],
	};
	const result = complete("<!-- @include: ch", config);
	assert.ok(result);
	assert.equal(result.from, 15);
	assert.deepEqual(
		result.options.map((option) => option.apply),
		["chapters/intro.md"],
	);
});

test("completes dynamic theme names as directive values", () => {
	const result = complete("---\ntheme: wh");
	assert.ok(result);
	assert.equal(result.from, 11);
	assert.deepEqual(
		result.options.map((option) => option.label),
		["default", "gaia", "whs"],
	);
});

test("completes spot directives and CSS-derived class names in comments", () => {
	const directiveResult = complete("# Slide\n\n<!-- _cl");
	assert.ok(directiveResult?.options.some((option) => option.label === "_class"));

	const valueResult = complete("# Slide\n\n<!-- _class: ti");
	assert.ok(valueResult);
	assert.deepEqual(
		valueResult.options.map((option) => option.label),
		["lead", "invert", "title-page", "card"],
	);
});

test("completes CSS-derived class names in inline HTML", () => {
	const result = complete('<div class="ti');
	assert.ok(result?.options.some((option) => option.label === "title-page"));
});

test("only completes HTML tags allowed by Marp", () => {
	const result = complete("<");
	assert.ok(result);
	assert.ok(result.options.some((option) => option.label === "div"));
	assert.ok(result.options.some((option) => option.label === "img"));
	assert.ok(!result.options.some((option) => option.label === "script"));
	assert.ok(!result.options.some((option) => option.label === "iframe"));
});

test("replaces CodeMirror's broad Markdown HTML completion source", () => {
	const source = createEditorCompletionSource(() => markdownConfig);
	const state = EditorState.create({
		doc: "<",
		extensions: [marpMarkdown(), EditorState.languageData.of(() => [{ autocomplete: source }])],
	});
	const sources = state.languageDataAt<CompletionSource>("autocomplete", state.doc.length);

	assert.deepEqual(sources, [source]);
});

test("keeps CodeMirror's HTML completions out of HTML comments", () => {
	const source = createEditorCompletionSource(() => markdownConfig);
	const doc = "# Slide\n\n<!-- ";
	const state = EditorState.create({
		doc,
		extensions: [marpMarkdown(), EditorState.languageData.of(() => [{ autocomplete: source }])],
	});

	assert.deepEqual(state.languageDataAt<CompletionSource>("autocomplete", doc.length), [source]);
});

test("completes image paths relative to the current Markdown file", () => {
	const result = complete("![Portrait](images/po");
	assert.ok(result);
	assert.equal(result.from, 12);
	assert.deepEqual(
		result.options.map((option) => option.apply),
		["images/portrait.png", "../shared/logo.svg"],
	);
});

test("preserves root-style paths for Markdown images", () => {
	const result = complete("![](/shared/lo");
	assert.ok(result?.options.some((option) => option.apply === "/shared/logo.svg"));
});

test("completes paths in Marp background image directives", () => {
	const result = complete('<!-- _backgroundImage: url("../shared/lo');
	assert.ok(result?.options.some((option) => option.apply === "../shared/logo.svg"));
});

test("wraps a path selected directly after backgroundImage in url()", () => {
	const result = complete("---\nbackgroundImage: images/po");
	assert.ok(result?.options.some((option) => option.apply === 'url("images/portrait.png")'));
});

test("completes project paths inside CSS url()", () => {
	const result = complete('section { background: url("fonts/in', {
		...markdownConfig,
		fileKind: "css",
		currentFileId: "theme/theme.css",
	});
	assert.ok(result?.options.some((option) => option.apply === "fonts/inter.woff2"));
	assert.ok(!result?.options.some((option) => option.apply === "../decks/talk.md"));
});

test("completes the Marp CSS theme marker", () => {
	const result = complete("/* @th", {
		...markdownConfig,
		fileKind: "css",
		currentFileId: "theme/company.css",
	});
	assert.equal(result?.options[0]?.label, "@theme");
	assert.equal(result?.options[0]?.apply, "@theme company */");
});

test("sanitizes a CSS filename for the default theme marker", () => {
	const result = complete("/* @th", {
		...markdownConfig,
		fileKind: "css",
		currentFileId: "theme/Company Theme.css",
	});
	assert.equal(result?.options[0]?.apply, "@theme company-theme */");
});

test("completes registered themes and CSS files in @import", () => {
	const result = complete('@import "', {
		...markdownConfig,
		fileKind: "css",
		currentFileId: "theme/company.css",
	});
	assert.ok(result?.options.some((option) => option.apply === "default"));
	assert.ok(result?.options.some((option) => option.apply === "theme.css"));
	assert.ok(!result?.options.some((option) => option.apply === "fonts/inter.woff2"));
});

test("completes Marp selectors and project theme classes in CSS", () => {
	const result = complete("section.ti", {
		...markdownConfig,
		fileKind: "css",
		currentFileId: "theme/theme.css",
	});
	assert.ok(result?.options.some((option) => option.apply === "section.title-page"));
});

test("adds project completions without replacing CodeMirror CSS completions", () => {
	const source = createEditorCompletionSource(() => ({
		...markdownConfig,
		fileKind: "css",
	}));
	const state = EditorState.create({
		doc: "section",
		extensions: [css(), EditorState.languageData.of(() => [{ autocomplete: source }])],
	});
	const sources = state.languageDataAt<CompletionSource>("autocomplete", state.doc.length);

	assert.ok(sources.includes(source));
	assert.ok(sources.includes(cssCompletionSource));
});

test("extracts class names only from CSS selector preludes", () => {
	assert.deepEqual(
		extractThemeClassNames(`
			/* .commented-out { content: "}"; } */
			section.hero, .card:hover { background: url("image.with-dots.png"); }
			@media print { section.print-only { content: "{ .not-a-selector }"; } }
		`),
		["hero", "card", "print-only"],
	);
});

const tailwindCatalog: TailwindCatalog = {
	classes: ["-mt-4", "bg-sky-500", "grid", "mt-4"],
	variants: ["hover", "md"],
	toCss: (candidate) => (candidate === "grid" ? ".grid { display: grid; }" : null),
};
const tailwindConfig: EditorCompletionConfig = {
	...markdownConfig,
	loadTailwindCatalog: () => Promise.resolve(tailwindCatalog),
};
const tailwindDeck = "---\nmarp: true\ntailwind: true\n---\n\n";

async function completeAsync(
	doc: string,
	config: EditorCompletionConfig = tailwindConfig,
): Promise<CompletionResult | null> {
	const state = EditorState.create({ doc });
	return await createEditorCompletionSource(() => config)(
		new CompletionContext(state, doc.length, false),
	);
}

test("completes Tailwind classes and variants after theme classes in decks that enable it", async () => {
	const doc = `${tailwindDeck}<div class="card g`;
	const result = await completeAsync(doc);
	assert.ok(result);
	assert.equal(result.from, doc.length - 1);
	assert.deepEqual(
		result.options.map((option) => option.label),
		["lead", "invert", "title-page", "card", "bg-sky-500", "grid", "mt-4", "hover:", "md:"],
	);
	assert.ok(result.validFor instanceof RegExp && !result.validFor.test("-m"));
});

test("completes the Tailwind utility after its variant prefix", async () => {
	const doc = `${tailwindDeck}<div class="md:hover:bg`;
	const result = await completeAsync(doc);
	assert.equal(result?.from, doc.length - 2);
});

test("offers negative Tailwind utilities only after a leading dash", async () => {
	const result = await completeAsync(`${tailwindDeck}<div class="md:-m`);
	assert.deepEqual(
		result?.options.map((option) => option.label),
		["-mt-4"],
	);
});

test("completes Tailwind classes in slide class directives enabled by a comment", async () => {
	const result = await completeAsync("<!-- tailwind: true -->\n\n<!-- _class: lead gr");
	assert.ok(result?.options.some((option) => option.label === "grid"));
	assert.ok(result?.options.some((option) => option.label === "lead"));
});

test("leaves Tailwind out of decks without the directive or a loadable catalog", async () => {
	const disabled = complete('<div class="g', tailwindConfig);
	assert.ok(!disabled?.options.some((option) => option.label === "grid"));

	const failing = await completeAsync(`${tailwindDeck}<div class="g`, {
		...markdownConfig,
		loadTailwindCatalog: () => Promise.reject(new Error("offline")),
	});
	assert.deepEqual(
		failing?.options.map((option) => option.label),
		["lead", "invert", "title-page", "card"],
	);
});

test("offers Marp slash snippets at the start of Markdown and CSS lines", () => {
	const markdown = complete("---\nmarp: true\n---\n/sl");
	assert.ok(markdown);
	const labels = markdown.options.map((option) => option.label);
	assert.ok(labels.includes("/slide"));
	assert.ok(labels.includes("/two-col"));
	assert.ok(labels.includes("/bg"));

	const frontmatter = complete("---\n/sl");
	assert.equal(frontmatter, null);

	const cssResult = complete("/th", {
		...markdownConfig,
		fileKind: "css",
		currentFileId: "theme.css",
	});
	assert.ok(cssResult);
	assert.deepEqual(
		cssResult.options.map((option) => option.label),
		["/theme"],
	);
});
