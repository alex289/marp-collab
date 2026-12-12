import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { addScriptNonce } from "./csp-nonce.ts";

describe("addScriptNonce", () => {
	test("tags every inline script with the nonce", () => {
		const html = "<head><script>a()</script><script type='module'>b()</script></head>";
		assert.equal(
			addScriptNonce(html, "abc+/="),
			`<head><script nonce="abc+/=">a()</script><script nonce="abc+/=" type='module'>b()</script></head>`,
		);
	});

	test("leaves other tags alone", () => {
		const html = "<scripts></scripts><noscript></noscript>";
		assert.equal(addScriptNonce(html, "abc"), html);
	});

	test("does nothing without a usable nonce", () => {
		const html = "<script>a()</script>";
		assert.equal(addScriptNonce(html, undefined), html);
		assert.equal(addScriptNonce(html, '" onload="x'), html);
	});
});
