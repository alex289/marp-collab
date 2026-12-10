import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { equal, ok } from "node:assert/strict";
import { DEV_AUTH_SECRET, authSecretProblem } from "./auth-secret.ts";

test("rejects missing, placeholder and short auth secrets", () => {
	ok(authSecretProblem(undefined));
	ok(authSecretProblem(""));
	ok(authSecretProblem("your-secret-key"));
	ok(authSecretProblem(DEV_AUTH_SECRET));
	ok(authSecretProblem("short-secret"));
	equal(authSecretProblem("a".repeat(16) + "B".repeat(16)), null);
});

test(".env.example uses the development placeholder", async () => {
	const example = await readFile(new URL("../../.env.example", import.meta.url), "utf8");
	equal(example.match(/^AUTH_SECRET=(.*)$/m)?.[1], DEV_AUTH_SECRET);
});
