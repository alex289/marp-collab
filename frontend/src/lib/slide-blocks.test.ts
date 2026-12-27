import assert from "node:assert/strict";
import test from "node:test";
import { Marp } from "@marp-team/marp-core";
import * as Y from "yjs";
import { computeMinimalSplice } from "../../../shared/collaboration.ts";
import {
	editSlideDeck,
	getEditableSlideDeck,
	getSectionMarkerSlides,
	getSlideNavigationLines,
	getSlideSections,
} from "./slide-blocks.ts";
import { countMarpSlides, getLineForSlideIndex, scanDeck } from "./slide-count.ts";

function parseDeck(markdown: string) {
	const { contentLineIndex, dividers } = scanDeck(markdown);
	const parsed = getEditableSlideDeck(markdown, {
		startLines: [0, ...dividers.map((divider) => divider.lineIndex)],
		frontMatterEnd: contentLineIndex,
	});
	assert.ok(parsed);
	return parsed;
}

const deck = [
	"---",
	"marp: true",
	"---",
	"",
	"# One",
	"",
	"---",
	"",
	"# Two",
	"",
	"---",
	"",
	"# Three",
	"",
].join("\n");

test("splits front matter, bodies and dividers", () => {
	const { frontMatter, blocks, separators } = parseDeck(deck);

	assert.equal(frontMatter, "---\nmarp: true\n---\n\n");
	assert.deepEqual(blocks, ["# One\n\n", "# Two\n\n", "# Three\n"]);
	assert.deepEqual(separators, ["---\n\n", "---\n\n"]);
});

test("round-trips an unmodified deck", () => {
	const { frontMatter, blocks, separators } = parseDeck(deck);
	const rejoined =
		frontMatter + blocks.map((block, index) => block + (separators[index] ?? "")).join("");

	assert.equal(rejoined, deck);
});

test("treats a deck without front matter as one leading block", () => {
	const { frontMatter, blocks } = parseDeck("# Only\n");

	assert.equal(frontMatter, "");
	assert.deepEqual(blocks, ["# Only\n"]);
});

test("ignores dividers inside fenced code", () => {
	const withFence = "# One\n\n```\n---\n```\n\n---\n\n# Two\n";
	const { blocks } = parseDeck(withFence);

	assert.equal(blocks.length, 2);
	assert.ok(blocks[0].includes("```\n---\n```"));
});

test("moves the first slide to the end", () => {
	const moved = editSlideDeck(parseDeck(deck), { type: "move", indices: [0], slot: 3 });

	assert.equal(
		moved?.markdown,
		[
			"---",
			"marp: true",
			"---",
			"",
			"# Two",
			"",
			"---",
			"",
			"# Three",
			"",
			"---",
			"",
			"# One",
			"",
			"",
		].join("\n"),
	);
});

test("moves the last slide to the front", () => {
	const moved = editSlideDeck(parseDeck(deck), { type: "move", indices: [2], slot: 0 });

	assert.equal(
		moved?.markdown,
		[
			"---",
			"marp: true",
			"---",
			"",
			"# Three",
			"",
			"---",
			"",
			"# One",
			"",
			"---",
			"",
			"# Two",
			"",
			"",
		].join("\n"),
	);
});

test("keeps the front matter attached to the top of the deck", () => {
	const moved = editSlideDeck(parseDeck(deck), { type: "move", indices: [0], slot: 3 });

	assert.ok(moved?.markdown.startsWith("---\nmarp: true\n---\n"));
});

test("keeps the slide count stable across a move", () => {
	const moved = editSlideDeck(parseDeck(deck), { type: "move", indices: [2], slot: 0 });
	assert.ok(moved);

	assert.equal(countMarpSlides(moved.markdown), countMarpSlides(deck));
});

test("inserts the blank line a divider needs so text stays a paragraph", () => {
	const tight = "# One\n\n---\n\nTrailing text";
	const moved = editSlideDeck(parseDeck(tight), { type: "move", indices: [1], slot: 0 });
	assert.ok(moved);

	assert.equal(moved.markdown, "Trailing text\n\n---\n\n# One\n\n");
	assert.equal(countMarpSlides(moved.markdown), 2);
});

test("preserves the divider spelling in its original slot", () => {
	const mixed = "# One\n\n-----\n\n# Two\n\n---\n\n# Three\n";
	const moved = editSlideDeck(parseDeck(mixed), { type: "move", indices: [0], slot: 3 });

	assert.equal(moved?.markdown, "# Two\n\n-----\n\n# Three\n\n---\n\n# One\n\n");
});

test("returns null for no-op and out-of-range moves", () => {
	const parsed = parseDeck(deck);

	assert.equal(editSlideDeck(parsed, { type: "move", indices: [1], slot: 1 }), null);
	assert.equal(editSlideDeck(parsed, { type: "move", indices: [1], slot: 2 }), null);
	assert.equal(editSlideDeck(parsed, { type: "move", indices: [-1], slot: 0 }), null);
	assert.equal(editSlideDeck(parsed, { type: "move", indices: [9], slot: 0 }), null);
	assert.equal(editSlideDeck(parsed, { type: "move", indices: [0], slot: 99 }), null);
	assert.equal(editSlideDeck(parseDeck("# Only\n"), { type: "move", indices: [0], slot: 1 }), null);
});

test("edits explicit Marp dividers while leaving Setext headings and notes in their slides", () => {
	const source = "First heading\n---\n\n<!--\n---\n-->\n\n* * *\n\n# Second";
	const parsed = getEditableSlideDeck(source, { startLines: [0, 7], frontMatterEnd: 0 });
	assert.ok(parsed);
	const edited = editSlideDeck(parsed, { type: "duplicate", index: 0 });
	assert.ok(edited);
	assert.equal(edited.slideCount, 3);
	assert.deepEqual(new Marp().render(edited.markdown).comments, [["---"], ["---"], []]);
	assert.ok(edited.markdown.includes("* * *"));
	assert.equal(getEditableSlideDeck(source, { startLines: [0, 9], frontMatterEnd: 0 }), null);
});

test("keeps section labels in source and moves the whole section", () => {
	const first = editSlideDeck(parseDeck(deck), {
		type: "name-section",
		index: 0,
		name: 'Intro "quoted"',
	});
	assert.ok(first);
	const second = editSlideDeck(parseDeck(first.markdown), {
		type: "name-section",
		index: 1,
		name: "Findings",
	});
	assert.ok(second);
	const moved = editSlideDeck(parseDeck(second.markdown), {
		type: "move-section-up",
		index: 1,
	});
	assert.ok(moved);
	assert.deepEqual(getSlideSections(parseDeck(moved.markdown)), [
		{ name: "Findings", start: 0, end: 2 },
		{ name: 'Intro "quoted"', start: 2, end: 3 },
	]);
	assert.match(moved.markdown, /# Two[\s\S]+# Three[\s\S]+# One/);
	assert.match(moved.markdown, /\n<!-- section: Findings -->\n\n# Two/);
	const rendered = new Marp().render(moved.markdown);
	assert.deepEqual(rendered.comments, [["section: Findings"], [], ['section: Intro "quoted"']]);
	assert.doesNotMatch(rendered.html, /Findings|quoted/);
});

test("keeps a moved slide in its section until it passes the boundary", () => {
	const sectioned = [
		"<!-- section: A -->",
		"# a0",
		"---",
		"# a1",
		"---",
		"# a2",
		"---",
		"<!-- section: B -->",
		"# b0",
		"---",
		"# b1",
	].join("\n\n");
	const titles = (markdown: string) => {
		const parsed = parseDeck(markdown);
		return getSlideSections(parsed).map(({ name, start, end }) => [
			name,
			parsed.blocks.slice(start, end).map((block) => /# (\w+)/.exec(block)?.[1]),
		]);
	};
	const move = (indices: number[], slot: number) =>
		editSlideDeck(parseDeck(sectioned), { type: "move", indices, slot })?.markdown ?? "";

	assert.deepEqual(titles(move([1], 3)), [
		["A", ["a0", "a2", "a1"]],
		["B", ["b0", "b1"]],
	]);
	assert.deepEqual(titles(move([2], 4)), [
		["A", ["a0", "a1"]],
		["B", ["b0", "a2", "b1"]],
	]);
	assert.deepEqual(titles(move([3], 2)), [
		["A", ["a0", "a1", "b0", "a2"]],
		["B", ["b1"]],
	]);
	assert.deepEqual(titles(move([4], 3)), [
		["A", ["a0", "a1", "a2"]],
		["B", ["b1", "b0"]],
	]);
});

test("replaces an empty section marker and keeps every name inside its comment", () => {
	for (const [name, saved] of [
		["A --> B", "A -> B"],
		["a ---> b", "a -> b"],
	]) {
		const named = editSlideDeck(parseDeck("<!-- section: -->\n\n# One"), {
			type: "name-section",
			index: 0,
			name,
		});
		assert.equal(named?.markdown, `<!-- section: ${saved} -->\n\n# One`);
		assert.deepEqual(getSlideSections(parseDeck(named.markdown)), [
			{ name: saved, start: 0, end: 1 },
		]);
	}
	assert.deepEqual(getSlideSections(parseDeck("<!-- section: -->\n\n# One")), [
		{ name: null, start: 0, end: 1 },
	]);
});

test("finds the slides led by a section comment, as the overview reads them", () => {
	const source = [
		"<!-- section: A -->",
		"# One",
		"---",
		"# Two\n\n<!-- section: not a label -->",
		"---",
		"<!-- section: -->",
		"# Three",
	].join("\n\n");
	const rendered = new Marp().render(source);
	const startLines = [0, 4, 10];
	assert.deepEqual(rendered.comments.length, 3);
	assert.deepEqual([...getSectionMarkerSlides(source, { startLines, frontMatterEnd: 0 })], [0, 2]);
});

test("moves keep an empty marker on an unnamed slide", () => {
	const source = "<!-- section: -->\n\n# One\n\n---\n\n# Two";
	const moved = editSlideDeck(parseDeck(source), {
		type: "move",
		indices: [0],
		slot: 2,
	});
	assert.equal(moved?.markdown, "# Two\n\n---\n\n<!-- section: -->\n\n# One\n\n");
	assert.deepEqual(moved?.origins, [1, null]);
});

test("retains a section after deleting its opening slide and keeps deck directives after deleting all slides", () => {
	const preamble = "<!-- theme: gaia -->\n\n";
	const marker = "<!-- section: Opening -->\n\n";
	const source = preamble + marker + "# One\n\n---\n\n# Two";
	const parsed = parseDeck(source);
	const reduced = editSlideDeck(parsed, { type: "delete", indices: [0] });
	assert.equal(reduced?.markdown, preamble + marker + "# Two");
	const empty = editSlideDeck(parsed, { type: "delete", indices: [0, 1] });
	assert.equal(empty?.markdown, preamble);
	assert.equal(
		editSlideDeck(parseDeck(preamble), { type: "add", index: 0 })?.markdown,
		preamble + "# New slide\n",
	);
});

test("keeps an empty opening slide from consuming the next slide as YAML", () => {
	const moved = editSlideDeck(parseDeck("# One\n\n---\n\n# Two\n\n---"), {
		type: "move",
		indices: [2],
		slot: 0,
	});
	assert.ok(moved);
	assert.deepEqual(new Marp().render(moved.markdown).comments, [[], [], []]);
	assert.ok(moved.markdown.startsWith("\n---\n"));
});

test("can jump to a blank last slide after a divider at the end of the file", () => {
	const source = "# One\r\n\r\n---";
	assert.deepEqual(
		getSlideNavigationLines(source, { startLines: [0, 2], frontMatterEnd: 0 }),
		[1, 3],
	);
});

test("keeps leading mixed deck defaults while deleting the first slide", () => {
	const defaults = "<!--\ntheme: gaia\npaginate: true\n-->\n\n";
	const source = defaults + "<!-- _class: lead -->\n\n# One\n\n---\n\n# Two";
	const result = editSlideDeck(parseDeck(source), { type: "delete", indices: [0] });
	assert.equal(result?.markdown, defaults + "# Two");
});

test("bulk deletion and moves retain concurrent edits inside an untouched slide", () => {
	for (const type of ["delete", "move"] as const) {
		const left = new Y.Doc();
		const right = new Y.Doc();
		const source = "# One\n\n---\n\n# Two retained text\n\n---\n\n# Three";
		const content = left.getText("content");
		content.insert(0, source);
		Y.applyUpdate(right, Y.encodeStateAsUpdate(left));
		const shared = Y.encodeStateVector(right);

		const action =
			type === "delete" ? { type, indices: [0, 2] } : { type, indices: [0, 2], slot: 3 };
		const edit = editSlideDeck(parseDeck(source), action);
		assert.ok(edit);
		left.transact(() => {
			for (const { index, deleteCount, insert } of [...edit.splices].reverse()) {
				content.delete(index, deleteCount);
				content.insert(index, insert);
			}
		});
		assert.equal(content.toJSON(), edit.markdown);

		right.getText("content").insert(source.indexOf("retained"), "concurrent ");
		Y.applyUpdate(left, Y.encodeStateAsUpdate(right, shared));
		assert.equal(content.toJSON(), edit.markdown.replace("retained", "concurrent retained"));
		left.destroy();
		right.destroy();
	}
});

test("splices only the region that changed", () => {
	assert.deepEqual(computeMinimalSplice("abcdef", "abXYef"), {
		index: 2,
		deleteCount: 2,
		insert: "XY",
	});
	assert.deepEqual(computeMinimalSplice("abc", "abcdef"), {
		index: 3,
		deleteCount: 0,
		insert: "def",
	});
	assert.deepEqual(computeMinimalSplice("abcdef", "abc"), {
		index: 3,
		deleteCount: 3,
		insert: "",
	});
	assert.equal(computeMinimalSplice("same", "same"), null);
});

test("applying the splice reproduces the target text", () => {
	const moved = editSlideDeck(parseDeck(deck), { type: "move", indices: [0], slot: 3 });
	assert.ok(moved);
	const splice = computeMinimalSplice(deck, moved.markdown);

	assert.ok(splice);
	assert.equal(
		deck.slice(0, splice.index) + splice.insert + deck.slice(splice.index + splice.deleteCount),
		moved.markdown,
	);
});

test("never splits a surrogate pair", () => {
	// Both strings share the high surrogate of a different emoji at the seam.
	const splice = computeMinimalSplice("a😀b", "a😃b");

	assert.ok(splice);
	assert.equal(
		"a😀b".slice(0, splice.index) + splice.insert + "a😀b".slice(splice.index + splice.deleteCount),
		"a😃b",
	);
	assert.equal(splice.index, 1);
	assert.equal(splice.deleteCount, 2);
});

test("slide-count helpers agree with the block split", () => {
	assert.equal(countMarpSlides(deck), 3);
	assert.equal(getLineForSlideIndex(deck, 0), 4);
	assert.equal(getLineForSlideIndex(deck, 1), 8);
	assert.equal(getLineForSlideIndex(deck, 2), 12);
});

test("slide-count handles decks without front matter or dividers", () => {
	assert.equal(countMarpSlides(""), 1);
	assert.equal(countMarpSlides("# Only"), 1);
	assert.equal(getLineForSlideIndex("# Only", 0), 1);
});

test("assigns presenters without touching notes, code or section markers", () => {
	const source = [
		"---\nmarp: true\n---\n\n<!-- section: Intro -->\n\n# One\n",
		"```html\n<!-- presenter: Ada -->\n```\n\n<!-- presenter: Ada -->\n<!-- note -->\n\n# Two\n",
		"<!-- presenter: Bob -->\n\n# Three\n",
		"# Four <!-- presenter: Ada -->\n",
	].join("\n---\n\n");
	const parsed = parseDeck(source);
	const edit = editSlideDeck(parsed, {
		type: "assign-presenters",
		index: 1,
		current: [null, "Ada", "Bob", "Ada"],
		presenters: ["Bob", "Bob", "Bob", "Bob --> x"],
	});

	assert.ok(edit);
	assert.equal(
		edit.markdown,
		[
			"---\nmarp: true\n---\n\n<!-- section: Intro -->\n\n<!-- presenter: Bob -->\n\n# One\n",
			"```html\n<!-- presenter: Ada -->\n```\n\n<!-- presenter: Bob -->\n<!-- note -->\n\n# Two\n",
			"<!-- presenter: Bob -->\n\n# Three\n",
			"<!-- presenter: Bob -> x -->\n\n# Four <!-- presenter: Ada -->\n",
		].join("\n---\n\n"),
	);
	assert.equal(edit.index, 1);
	assert.deepEqual(edit.origins, [0, 1, 2, 3]);
	assert.deepEqual(
		getSlideSections(parseDeck(edit.markdown)).map(({ name }) => name),
		["Intro"],
	);

	const document = new Y.Doc();
	const text = document.getText();
	text.insert(0, source);
	for (const { index, deleteCount, insert } of [...edit.splices].reverse()) {
		text.delete(index, deleteCount);
		text.insert(index, insert);
	}
	assert.equal(text.toJSON(), edit.markdown);
});

test("keeps a section marker on its own line when assigning a presenter", () => {
	const edit = editSlideDeck(parseDeck("<!-- section: End -->"), {
		type: "assign-presenters",
		index: 0,
		current: [null],
		presenters: ["Ada"],
	});

	assert.equal(edit?.markdown, "<!-- section: End -->\n\n<!-- presenter: Ada -->\n\n");
});

test("refuses to assign presenters when the slides do not match", () => {
	for (const presenters of [["Ada"], ["Ada", "Ada", ""], ["Ada", "Ada", "A\nB"]]) {
		assert.equal(
			editSlideDeck(parseDeck(deck), {
				type: "assign-presenters",
				index: 0,
				current: [null, null, null],
				presenters,
			}),
			null,
		);
	}
});
