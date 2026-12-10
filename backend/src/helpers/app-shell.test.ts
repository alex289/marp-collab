import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { Hono } from "hono";
import { buildContentSecurityPolicy, CSP_NONCE_PLACEHOLDER, serveAppShell } from "./app-shell.ts";

function directives(policy: string): Map<string, string> {
	return new Map(
		policy.split("; ").map((directive) => {
			const [name, ...values] = directive.split(" ");
			return [name, values.join(" ")];
		}),
	);
}

describe("buildContentSecurityPolicy", () => {
	test("allows only the bundle and nonce-tagged inline scripts", () => {
		const policy = directives(buildContentSecurityPolicy("abc", "https://slides.example.com"));
		assert.equal(policy.get("script-src"), "'self' 'nonce-abc'");
		assert.equal(policy.get("object-src"), "'none'");
		assert.equal(policy.get("base-uri"), "'none'");
		assert.doesNotMatch(policy.get("script-src") ?? "", /unsafe/);
	});

	test("allows the collab WebSocket of the public origin", () => {
		assert.equal(
			directives(buildContentSecurityPolicy("n", "https://slides.example.com/")).get("connect-src"),
			"'self' wss://slides.example.com",
		);
		assert.equal(
			directives(buildContentSecurityPolicy("n", "http://localhost:8787")).get("connect-src"),
			"'self' ws://localhost:8787",
		);
		assert.equal(
			directives(buildContentSecurityPolicy("n", "not a url")).get("connect-src"),
			"'self'",
		);
		assert.equal(
			directives(buildContentSecurityPolicy("n", undefined)).get("connect-src"),
			"'self'",
		);
	});
});

describe("serveAppShell", () => {
	let root: string;

	before(async () => {
		root = await mkdtemp(join(tmpdir(), "app-shell-"));
		await writeFile(
			join(root, "index.html"),
			`<meta property="csp-nonce" nonce="${CSP_NONCE_PLACEHOLDER}" /><script type="module" nonce="${CSP_NONCE_PLACEHOLDER}" src="/a.js"></script>`,
		);
	});

	after(async () => {
		await rm(root, { recursive: true, force: true });
	});

	test("fills in a fresh nonce that matches the policy", async () => {
		const app = new Hono();
		app.get("*", serveAppShell(root));

		const first = await app.request("/presentations/1");
		const second = await app.request("/");
		const firstBody = await first.text();

		const nonce = /nonce="([^"]+)"/.exec(firstBody)?.[1];
		assert.ok(nonce);
		assert.doesNotMatch(firstBody, new RegExp(CSP_NONCE_PLACEHOLDER));
		assert.equal(firstBody.split(`nonce="${nonce}"`).length, 3);
		assert.match(
			first.headers.get("Content-Security-Policy") ?? "",
			new RegExp(`'nonce-${nonce.replace(/[+/]/g, "\\$&")}'`),
		);
		assert.equal(first.headers.get("Cache-Control"), "no-store");
		assert.match(first.headers.get("Content-Type") ?? "", /^text\/html/);
		assert.doesNotMatch(
			await second.text(),
			new RegExp(`nonce="${nonce.replace(/[+/]/g, "\\$&")}"`),
		);
	});
});
