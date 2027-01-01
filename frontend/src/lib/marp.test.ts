import assert from "node:assert/strict";
import { test } from "node:test";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { TeX } from "@mathjax/src/mjs/input/tex.js";
import { MathJaxNewcmFont } from "@mathjax/mathjax-newcm-font/mjs/svg.js";
import {
	createMarpRenderer,
	getSlideAddons,
	rewriteCssUrls,
	subscribeSlideAddons,
} from "./marp.ts";
import { mathGlyphFiles } from "./math-glyphs.ts";

const files = "/api/v1/projects/p/files";

test("rewrites quoted CSS paths and puts the query before the fragment", () => {
	const rewrite = (css: string) => rewriteCssUrls(css, "p", "themes/a.css", "t", 2);

	assert.equal(rewrite('url("my bg (1).png")'), `url("${files}/themes/my bg (1).png?v=2&token=t")`);
	assert.equal(rewrite("url( 'x.eot?#iefix' )"), `url('${files}/themes/x.eot?v=2&token=t#iefix')`);
	assert.equal(rewrite("url(../i.svg#home)"), `url(${files}/i.svg?v=2&token=t#home)`);
	for (const css of ["url(#a)", 'url("https://e.com/a b")', "url('data:image/svg+xml,url(x)')"]) {
		assert.equal(rewrite(css), css);
	}
});

test("puts the query of slide images before the fragment", () => {
	const { html } = createMarpRenderer("p").render("![](icons.svg#home)", "deck.md", 2);

	assert.ok(html.includes(`${files}/icons.svg?v=2#home`), html);
});

/** Renders again after each loaded add-on until the slides contain everything expected. */
async function renderUntil(markdown: string, expected: string[]) {
	const renderer = createMarpRenderer("p");
	const first = renderer.render(markdown, "deck.md", 0).html;
	let resolve!: (html: string) => void;
	const complete = new Promise<string>((done) => {
		resolve = done;
	});
	const unsubscribe = subscribeSlideAddons(() => {
		const { html } = renderer.render(markdown, "deck.md", 0);
		if (expected.every((part) => html.includes(part))) {
			resolve(html);
		}
	});
	try {
		return { first, last: await complete };
	} finally {
		unsubscribe();
	}
}

test("knows every glyph file MathJax can ask for", () => {
	const { dynamicFiles } = MathJaxNewcmFont as unknown as { dynamicFiles: object };
	assert.deepEqual(Object.keys(mathGlyphFiles).sort(), Object.keys(dynamicFiles).sort());
});

test("asks for glyphs again after they failed to load", { timeout: 10_000 }, async () => {
	const load = mathGlyphFiles.calligraphic!;
	let attempts = 0;
	let resolve!: () => void;
	const failed = new Promise<void>((done) => {
		resolve = done;
	});
	mathGlyphFiles.calligraphic = () => {
		attempts++;
		resolve();
		return Promise.reject(new Error("offline"));
	};
	const renderer = createMarpRenderer("p");
	const markdown = String.raw`$\mathcal{L}$`;
	assert.ok(!renderer.render(markdown, "deck.md", 0).html.includes("<mjx-container"));
	await failed;
	await new Promise((done) => setTimeout(done));

	mathGlyphFiles.calligraphic = load;
	const { last } = await renderUntil(markdown, ["<mjx-container"]);
	assert.equal(attempts, 1);
	assert.ok(!last.includes("mathcal"));
});

test("keeps every add-on a deck needs at once", { timeout: 10_000 }, async () => {
	// Both are requested together; finish the glyphs after Shiki.
	const load = mathGlyphFiles.fraktur!;
	mathGlyphFiles.fraktur = async () => {
		await new Promise<void>((resolve) => {
			const unsubscribe = subscribeSlideAddons(() => {
				if (getSlideAddons().shikiPlugin) {
					unsubscribe();
					resolve();
				}
			});
		});
		return load();
	};
	const { first, last } = await renderUntil(
		["```js\nconst x = 1;\n```", String.raw`$\mathfrak{g}\text{ü}$`].join("\n\n"),
		["--marp-shiki-token-keyword", "<mjx-container"],
	);
	assert.ok(!first.includes("marp-shiki") && !first.includes("<mjx-container"));
	assert.ok(last.includes("--marp-shiki-token-keyword"));
	assert.ok(getSlideAddons().shikiPlugin);
});

test("renders code whose language breaks the highlighter", () => {
	const { html } = createMarpRenderer("p").render("```constructor\na < b\n```", "deck.md", 0);
	assert.ok(html.includes("a &lt; b"), html);
});

test("resolves images in Mermaid diagrams like other slide images", () => {
	const { html } = createMarpRenderer("p").render(
		'```mermaid\ngraph LR\n  A@{ img: "logo.png", label: "A", w: 60, h: 60 } --> B\n```',
		"decks/deck.md",
		2,
		"t",
	);
	assert.ok(html.includes(`<image href="${files}/decks/logo.png?v=2&amp;token=t"`), html);
});

test("frees MathJax instances after rendering", async () => {
	setFlagsFromString("--expose-gc");
	const collectGarbage = runInNewContext("gc") as () => void;
	const instances: WeakRef<object>[] = [];
	const tex = TeX as unknown as { tags: (options: object, configuration: object) => void };
	const { tags } = tex;
	tex.tags = (options, configuration) => {
		instances.push(new WeakRef(options));
		tags(options, configuration);
	};
	const renderer = createMarpRenderer("p");
	try {
		for (let render = 0; render < 5; render++) {
			renderer.render(`$x_${render}$`, "deck.md", 0);
		}
	} finally {
		tex.tags = tags;
	}
	await new Promise((resolve) => setImmediate(resolve));
	collectGarbage();
	assert.equal(instances.length, 5);
	// The last one may still be in use.
	assert.ok(instances.filter((instance) => instance.deref()).length <= 1);
});
