import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { equal, ok } from "node:assert/strict";
import { DEV_AUTH_SECRET, authSecretProblem, rotatedSecretsProblem } from "./auth-secret.ts";

test("rejects missing, placeholder and short auth secrets", () => {
	ok(authSecretProblem(undefined));
	ok(authSecretProblem(""));
	ok(authSecretProblem("your-secret-key"));
	ok(authSecretProblem(DEV_AUTH_SECRET));
	ok(authSecretProblem("short-secret"));
	ok(authSecretProblem(" ".repeat(40)));
	equal(authSecretProblem("a".repeat(16) + "B".repeat(16)), null);
});

test(".env.example uses the development placeholder", async () => {
	const example = await readFile(new URL("../../.env.example", import.meta.url), "utf8");
	equal(example.match(/^AUTH_SECRET=(.*)$/m)?.[1], DEV_AUTH_SECRET);
});

test("checks every secret in BETTER_AUTH_SECRETS", () => {
	const strong = "a".repeat(16) + "B".repeat(16);
	equal(rotatedSecretsProblem(undefined), null);
	equal(rotatedSecretsProblem(`2:${strong}, 1:${strong}`), null);
	ok(rotatedSecretsProblem(`2:${DEV_AUTH_SECRET},1:${strong}`));
	ok(rotatedSecretsProblem(`2:${strong},1:short`));
});
