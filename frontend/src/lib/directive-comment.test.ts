import assert from "node:assert/strict";
import { test } from "node:test";
import { parseDirectiveComment } from "./directive-comment.ts";

test("reads keys, values and their offsets", () => {
	const line = "  <!-- _theme :  gaia  --> ";
	const comment = parseDirectiveComment(line);

	assert.ok(comment);
	assert.equal(comment.underscore, "_");
	assert.equal(line.slice(comment.keyFrom, comment.keyFrom + comment.key.length), "theme");
	assert.equal(line.slice(comment.valueFrom, comment.valueFrom + comment.value.length), "gaia");
	assert.equal(line.slice(comment.from, comment.to), "<!-- _theme :  gaia  -->");

	assert.equal(parseDirectiveComment("<!-- @include: a b.md -->")?.key, "@include");
	assert.equal(parseDirectiveComment("<!-- theme: -->")?.value, "");
});

test("ignores other lines", () => {
	for (const line of ["<!-- note -->", "<!-- theme: gaia", "text <!-- theme: a -->", "<!--a:->"]) {
		assert.equal(parseDirectiveComment(line), null, line);
	}
});
