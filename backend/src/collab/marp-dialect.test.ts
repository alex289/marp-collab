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
