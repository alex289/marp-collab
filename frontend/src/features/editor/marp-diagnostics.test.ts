import { test } from "node:test";
import assert from "node:assert/strict";
import { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { findMarpDiagnostics, toCodeMirrorDiagnostics } from "./marp-diagnostics.ts";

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
	assert.match(items[5].message, /target a Markdown file/);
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

test("findMarpDiagnostics resolves includes like the renderer", () => {
	const items = findMarpDiagnostics(
		"<!-- @include: intro.markdown -->\n<!-- @include: /intro.markdown -->",
		{
			documentId: "presentation.md",
			projectFileIds: new Set(["intro.markdown"]),
			themeNames: [],
			projectThemes: [],
		},
	);

	assert.deepEqual(
		items.map((item) => item.message),
		["Included file not found in project: /intro.markdown"],
	);
});

test("quick fixes apply at the position the diagnostic moved to", () => {
	const content = "---\ntheme: defualt\n---\n";
	const diagnostics = toCodeMirrorDiagnostics(
		findMarpDiagnostics(content, {
			documentId: "presentation.md",
			projectFileIds: new Set(),
			themeNames: ["default"],
			projectThemes: [],
		}),
	);
	const applyAfterInsert = (index: number, insertAt: number) => {
		let state = EditorState.create({ doc: content });
		const edit = state.update({ changes: { from: insertAt, insert: "a: b\n" } });
		state = edit.state;
		const view = {
			get state() {
				return state;
			},
			dispatch(spec: Parameters<EditorState["update"]>[0]) {
				state = state.update(spec).state;
			},
		} as unknown as EditorView;
		const { from, to, actions } = diagnostics[index];
		actions![0].apply(view, edit.changes.mapPos(from, 1), edit.changes.mapPos(to, -1));
		return state.doc.toString();
	};

	assert.equal(applyAfterInsert(0, 4), "---\na: b\ntheme: default\n---\n");
	assert.equal(applyAfterInsert(1, 4), "---\nmarp: true\na: b\ntheme: defualt\n---\n");
});
