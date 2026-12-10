import { test } from "node:test";
import { equal, ok } from "node:assert/strict";
import { createRequire } from "node:module";
import { prepareMarpTheme, sanitizeThemeComments } from "../../../shared/marp-dialect.ts";

const require = createRequire(import.meta.url);
const { Marp } = require("@marp-team/marp-core") as typeof import("@marp-team/marp-core");

test("keeps theme metadata and ignores comment markers inside strings", () => {
	const { css, hasThemeName } = sanitizeThemeComments(
		'/*!\n * @theme a\n * @size 4:3 640px 480px\n * hello */\na::after{content:"/* @theme b */"}',
	);
	ok(hasThemeName);
	ok(css.includes("@theme a"));
	ok(css.includes("@size 4:3 640px 480px"));
	ok(!css.includes("hello"));
	ok(css.includes('content:"/* @theme b */"'));

	const theme = new Marp().themeSet.add(
		prepareMarpTheme("t.css", "/*\n * @theme custom\n * @auto-scaling true\n */\nsection{}"),
	);
	equal(theme.name, "custom");
	equal(theme.meta["auto-scaling"], "true");
});

test("names themes without a marker after the file", () => {
	ok(
		prepareMarpTheme("x/My Theme.css", "section{} /* @themes no */").startsWith(
			"/* @theme my-theme */",
		),
	);
});

test("parses hostile theme comments in linear time", () => {
	const css = `/* @theme evil */\n/* x\n${"!\n".repeat(200_000)}x */\n${"/**/".repeat(100_000)}`;
	const started = performance.now();
	new Marp().themeSet.add(prepareMarpTheme("evil.css", css));
	ok(performance.now() - started < 2000);
});

test("stays linear when the comment scan and PostCSS disagree", () => {
	const lines = "!\n".repeat(100_000);
	const cases = [
		`/* @theme evil\r${"!\r".repeat(100_000)}x */`,
		`/* @theme evil ${"! ".repeat(100_000)}x */`,
		`a{content:"x\n"} /* @theme evil \n${lines}x */`,
		`a\\"{} /* @theme evil \n${lines}x */`,
		`a{background:url(a"b)} /* @theme evil \n${lines}x */`,
	];
	for (const css of cases) {
		const started = performance.now();
		new Marp().themeSet.add(prepareMarpTheme("evil.css", css));
		ok(performance.now() - started < 2000);
	}
});

test("keeps line breaks that carry meaning", () => {
	const css = 'h1{content:"a\\\r\nb"}\n\n\n\n/*\n * @theme spaced\n */';
	const prepared = prepareMarpTheme("t.css", css);
	ok(prepared.includes('"a\\\r\nb"'));
	equal(new Marp().themeSet.add(prepared).name, "spaced");
});

test("keeps only safe link targets in rendered math", async () => {
	const { createMarpWithImageRewriter } = await import("./marp-images.ts");
	const math = [
		"$\\href{javascript:alert(1)}{x}$",
		"$$\\href{JaVaScRiPt:alert(1)}{y}$$",
		"$\\href{data:text/html,x}{z}$",
		"$\\href{https://example.com/}{ok}$",
	].join("\n\n");
	for (const engine of ["mathjax", "katex"]) {
		const marp = createMarpWithImageRewriter((src) => src, { script: false });
		const { html } = marp.render(`---\nmath: ${engine}\n---\n\n${math}`);
		const targets = [...html.matchAll(/\s(?:xlink:)?href\s*=\s*"([^"]*)"/gi)].map(
			(match) => match[1],
		);
		ok(!/javascript:/i.test(html.replace(/<annotation[\s\S]*?<\/annotation>/g, "")), engine);
		ok(
			targets.every((target) => /^(#|https:\/\/example\.com\/)/.test(target!)),
			`${engine}: ${targets.join(", ")}`,
		);
		if (engine === "mathjax") {
			ok(targets.some((target) => target === "https://example.com/"));
		}
	}
});
