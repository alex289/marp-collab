import { test } from "node:test";
import { equal, ok } from "node:assert/strict";
import { authSecretProblem } from "./auth-secret.ts";

test("rejects missing, placeholder and short auth secrets", () => {
	ok(authSecretProblem(undefined));
	ok(authSecretProblem(""));
	ok(authSecretProblem("your-secret-key"));
	ok(authSecretProblem("short-secret"));
	equal(authSecretProblem("a".repeat(16) + "B".repeat(16)), null);
});
