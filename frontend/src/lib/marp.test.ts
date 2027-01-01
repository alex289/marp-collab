import assert from "node:assert/strict";
import { test } from "node:test";
import { createMarpRenderer, rewriteCssUrls, subscribeSlideAddons } from "./marp.ts";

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

test("highlights code once Shiki is loaded", async () => {
	const renderer = createMarpRenderer("p");
	const markdown = "```js\nconst x = 1;\n```";
	const loaded = new Promise<void>((resolve) => {
		const unsubscribe = subscribeSlideAddons(() => {
			unsubscribe();
			resolve();
		});
	});

	assert.ok(!renderer.render(markdown, "deck.md", 0).html.includes("marp-shiki"));
	await loaded;
	for (const current of [renderer, createMarpRenderer("p")]) {
		assert.ok(current.render(markdown, "deck.md", 0).html.includes("--marp-shiki-token-keyword"));
	}
});
