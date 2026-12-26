import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { collectCssReferences } from "./css-url-scanner.ts";

describe("collectCssReferences", () => {
	test("skips comments, strings, and identifier-prefixed calls while extracting quoted and unquoted URLs", () => {
		const css = [
			"/* url(ignored-comment.png) */",
			'.a::after { content: "url(ignored-string.png)"; }',
			".b { background: custom-url(ignored-custom.png); }",
			".c { background: URL(  'fonts/my\\'font.woff2'  ); }",
			'.d { background: url("images/hero bg.png"); }',
			".e { background: url(assets/plain.svg); }",
			".f { background: url(var(--img)); }",
		].join("\n");

		const refs = collectCssReferences(css);
		assert.deepEqual(
			refs.map((ref) => ref.reference),
			["fonts/my\\'font.woff2", "images/hero bg.png", "assets/plain.svg", "var(--img)"],
		);
		for (const ref of refs) {
			assert.equal(css.slice(ref.from, ref.to), ref.reference);
		}
	});

	test("handles trailing newlines before ')' and stays linear on repeated unclosed url(", () => {
		const multiline = ".x { background: url(\n  images/a.png\n); }";
		const refs = collectCssReferences(multiline);
		assert.deepEqual(
			refs.map((ref) => ref.reference),
			["images/a.png"],
		);
		assert.equal(multiline.slice(refs[0]!.from, refs[0]!.to), "images/a.png");

		const adversarial = "url(".repeat(20_000);
		const start = performance.now();
		assert.deepEqual(collectCssReferences(adversarial), []);
		assert.ok(performance.now() - start < 500, "scanner took too long on adversarial input");

		const afterMalformed = 'a{b:url("a.png"/**/);c:url("b.png")}';
		assert.deepEqual(
			collectCssReferences(afterMalformed).map((ref) => ref.reference),
			["b.png"],
		);
	});
});
