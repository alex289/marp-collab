import { test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { createRequire } from "node:module";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { TeX } from "@mathjax/src/mjs/input/tex.js";
import {
	installMathSanitizer,
	prepareMarpTheme,
	sanitizeMathMarkup,
	sanitizeThemeComments,
} from "../../../shared/marp-dialect.ts";
import { createMarpWithImageRewriter } from "./marp-images.ts";

const require = createRequire(import.meta.url);
const { Marp } = require("@marp-team/marp-core/full") as typeof import("@marp-team/marp-core/full");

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

test("keeps only safe link targets in rendered math", () => {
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

const allowedMathAttributes = new Set([
	"class",
	"id",
	"style",
	"title",
	"role",
	"focusable",
	"aria-hidden",
	"is",
	"jax",
	"display",
	"xmlns",
	"viewbox",
	"preserveaspectratio",
	"width",
	"height",
	"x",
	"y",
	"x1",
	"y1",
	"x2",
	"y2",
	"d",
	"points",
	"transform",
	"fill",
	"stroke",
	"stroke-width",
	"pointer-events",
	"encoding",
	"mathvariant",
	"mathcolor",
	"overflow",
	"size",
	"stretchy",
	"fence",
	"separator",
	"lspace",
	"rspace",
	"href",
]);

function parseTags(html: string): { name: string; attributes: [string, string][] }[] {
	return [...html.matchAll(/<\/?([A-Za-z][\w:-]*)([^>]*)>/g)].map(([tag, name, rest]) => {
		const attributes = [...rest!.matchAll(/\s+([^\s"'<>/=]+)\s*=\s*"([^"]*)"/g)];
		const leftover = rest!.replace(/\s+([^\s"'<>/=]+)\s*=\s*"([^"]*)"/g, "").trim();
		ok(leftover === "" || leftover === "/", `malformed tag ${tag}`);
		return { name: name!, attributes: attributes.map(([, key, value]) => [key!, value!]) };
	});
}

function renderMath(engine: string, math: string): string {
	const marp = createMarpWithImageRewriter((src) => src, { script: false });
	const { html } = marp.render(`---\nmath: ${engine}\n---\n\n${math}`);
	const start = html.indexOf(">", html.indexOf("<section")) + 1;
	return html.slice(start, html.indexOf("</section>", start));
}

test("keeps math output to the markup MathJax and KaTeX emit", () => {
	const injections = [
		String.raw`$\href{https://x" onclick="alert(1)}{y}$`,
		String.raw`$$\href{https://x" onmouseover="alert(1)}{y}$$`,
		String.raw`$\href{https://x' onclick='alert(1)}{y}$`,
		String.raw`$\href{https://x"onclick="alert(1)}{y}$`,
		String.raw`$\href{https://x\" onclick=\"alert(1)}{y}$`,
		String.raw`$\href{https://x&quot; onclick=&quot;alert(1)}{y}$`,
		String.raw`$\href{https://x"><script>alert(1)</script>}{y}$`,
		String.raw`$\href{https://x"><img src=x onerror=alert(1)>}{y}$`,
		String.raw`$\href{https://x" style="x}{y}$`,
		String.raw`$\href{https://x <b>}{y}$`,
		String.raw`$\href{https://x}{\href{javascript:alert(1)}{z}}$`,
		String.raw`$\url{https://x" onclick="alert(1)}$`,
		String.raw`$\class{x" onclick="alert(1)}{y}$`,
		String.raw`$\cssId{x" onclick="alert(1)}{y}$`,
		String.raw`$\style{x" onclick="alert(1)}{y}$`,
		String.raw`$<tex-html><img src=x onerror=alert(1)></tex-html>$`,
	];
	for (const engine of ["mathjax", "katex"]) {
		for (const math of injections) {
			const html = renderMath(engine, math);
			const label = `${engine}: ${math}`;
			const tags = parseTags(html);
			for (const { name, attributes } of tags) {
				ok(!["script", "img", "iframe", "foreignobject"].includes(name.toLowerCase()), label);
				for (const [key, value] of attributes) {
					ok(!/^on/i.test(key), `${label}: ${key}`);
					ok(
						allowedMathAttributes.has(key.toLowerCase()) || /^data-[a-z-]+$/.test(key),
						`${label}: ${key}`,
					);
					if (/href$/i.test(key)) {
						equal(name, "a", label);
						ok(/^https:\/\/x$/.test(value), `${label}: ${value}`);
					}
				}
			}
			ok(!/javascript:/i.test(html.replace(/<annotation[\s\S]*?<\/annotation>/g, "")), label);
		}
	}
});

test("still renders ordinary math links", () => {
	const math = String.raw`$\href{https://example.com/a?b=1}{ok} + \frac{1}{2}$`;
	const mathjax = renderMath("mathjax", math);
	ok(mathjax.includes('<a href="https://example.com/a?b=1">'), mathjax);
	ok(mathjax.includes("<mjx-container"));
	ok(!mathjax.includes("marp-math-rejected"));
	const katex = renderMath("katex", math);
	ok(katex.includes('class="katex"'));
	ok(!katex.includes("marp-math-rejected"));
});

test("renders the markup MathJax uses for line breaks, shapes and proofs", () => {
	for (const math of [
		"x = y + z",
		String.raw`a\\b`,
		String.raw`\enclose{circle}{x}`,
		String.raw`\cancel{x}`,
		String.raw`\begin{prooftree}\AxiomC{A}\UnaryInfC{B}\end{prooftree}`,
	]) {
		const html = renderMath("mathjax", `$${math}$`);
		ok(html.includes("<mjx-container"), math);
		ok(!html.includes("marp-math-rejected"), math);
	}
	ok(!renderMath("katex", String.raw`$a\\b$`).includes("marp-math-rejected"));
});

test("renders glyphs from MathJax's separate font files in every render", async () => {
	for (let render = 0; render < 3; render++) {
		for (const math of [
			String.raw`\mathcal{L}\mathfrak{g}\mathscr{F}`,
			String.raw`\mathsf{x}\mathtt{x}`,
			String.raw`\text{für Привет}`,
		]) {
			ok(renderMath("mathjax", `$${math}$`).includes("<mjx-container"), math);
		}
		// Lets a rejected glyph request surface, which would end the server process.
		await new Promise((resolve) => setImmediate(resolve));
	}
});

function renderFence(info: string, source: string): string {
	const marp = createMarpWithImageRewriter((src) => src, { script: false });
	return marp.render(["```" + info, source, "```"].join("\n")).html;
}

test("keeps Mermaid diagrams free of active content", () => {
	ok(/<svg[^>]*class="pele/.test(renderFence("mermaid", "graph LR\n  A --> B")));

	for (const source of [
		'graph LR\n  A["<img src=x onerror=alert(1)>"] --> B["<script>alert(1)</script>"]',
		'graph LR\n  A["x\\" onload=\\"alert(1)"] --> B',
		'graph LR\n  A --> B\n  click A "javascript:alert(1)"',
		'graph LR\n  A --> B\n  click A href "java&#115;cript:alert(1)"',
		'graph LR\n  A --> B\n  click A "https://x&quot; onclick=&quot;alert(1)"',
		'graph LR\n  A --> B\n  style A fill:red"/><script>alert(1)</script>',
		"graph LR\n  A --> B\n  classDef x fill:url(javascript:alert(1))\n  class A x",
		'%%{init: {"themeCSS": "</style><script>alert(1)</script>"}}%%\ngraph LR\n  A --> B',
		"---\ntitle: <script>alert(1)</script>\n---\ngraph LR\n  A --> B",
		"sequenceDiagram\n  participant A as <img src=x onerror=alert(1)>\n  A->>B: <script>alert(1)</script>",
		'pie title <script>alert(1)</script>\n  "<img src=x onerror=alert(1)>" : 1',
	]) {
		for (const [tag, name] of renderFence("mermaid", source).matchAll(
			/<([A-Za-z][\w:-]*)(?:[^>"]|"[^"]*")*>/g,
		)) {
			ok(!/^(?:script|img|iframe|object|embed)$/i.test(name!), `${source}: ${tag}`);
			ok(!/\son\w+\s*=/i.test(tag.replace(/"[^"]*"/g, '""')), `${source}: ${tag}`);
			for (const [, url] of tag.matchAll(/\s(?:xlink:)?(?:href|src)="([^"]*)"/g)) {
				const { protocol } = new URL(url!.replaceAll("&amp;", "&"), "https://deck.example/");
				ok(/^(?:https?|mailto|tel):$/.test(protocol), `${source}: ${tag}`);
			}
		}
	}
});

test("highlights code without letting its content through as markup", () => {
	const html = renderFence("js {1}", "const x = '<script>alert(1)</script>';");
	ok(html.includes("--marp-shiki-token-keyword"), html);
	ok(html.includes("highlighted"), html);
	ok(!html.includes("<script"), html);
});

test("renders code without highlighting when its language breaks the highlighter", () => {
	for (const language of ["constructor", "toString", "__proto__"]) {
		ok(renderFence(language, "a < b").includes("a &lt; b"), language);
	}
});

test("rewrites images in Mermaid diagrams", () => {
	const seen: string[] = [];
	const marp = createMarpWithImageRewriter(
		(src) => {
			seen.push(src);
			return 'x"><script>&';
		},
		{ script: false },
	);
	const diagram = 'graph LR\n  A@{ img: "../a&b.png?x=1#f", label: "A", w: 60, h: 60 } --> B';
	const { html } = marp.render(["```mermaid", diagram, "```"].join("\n"));
	deepEqual(seen, ["../a&b.png?x=1#f"]);
	ok(html.includes('<image href="x&quot;&gt;&lt;script&gt;&amp;"'), html);
});

test("replaces math with unexpected markup by its escaped source", () => {
	const rules = { marp_math_inline: (_tokens: { content: string }[], _index: number) => "<img>" };
	installMathSanitizer({ renderer: { rules } });
	equal(
		rules.marp_math_inline([{ content: "a<b" }], 0),
		'<code class="marp-math-rejected">a&lt;b</code>',
	);
	equal(sanitizeMathMarkup("<svg><foreignObject></foreignObject></svg>"), null);
	equal(sanitizeMathMarkup('<g data-latex="<b>" data-c="1"></g>'), '<g data-c="1"></g>');
	equal(sanitizeMathMarkup('<a href="https://x" onclick="alert(1)">y</a>'), null);
	equal(sanitizeMathMarkup("<g><!-- x --></g>"), null);
	equal(sanitizeMathMarkup("<g class='x'></g>"), null);
	equal(sanitizeMathMarkup('<a href="javascript:x">y</a>'), "<a>y</a>");
	equal(sanitizeMathMarkup('<a href="https://x/">y</a>'), '<a href="https://x/">y</a>');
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
	try {
		for (let render = 0; render < 5; render++) {
			renderMath("mathjax", "$x$");
		}
	} finally {
		tex.tags = tags;
	}
	await new Promise((resolve) => setImmediate(resolve));
	collectGarbage();
	equal(instances.length, 5);
	// The last one may still be in use.
	ok(instances.filter((instance) => instance.deref()).length <= 1);
});
