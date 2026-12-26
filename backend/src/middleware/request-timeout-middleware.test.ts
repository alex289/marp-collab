import { describe, test } from "node:test";
import { equal, ok } from "node:assert/strict";
import { requestTimeoutMs } from "./request-timeout-middleware.ts";

const SECOND = 1000;
const MINUTE = 60 * SECOND;

describe("requestTimeoutMs", () => {
	test("keeps ordinary requests short", () => {
		equal(requestTimeoutMs("GET", "/api/v1/projects"), 30 * SECOND);
		equal(requestTimeoutMs("GET", "/api/v1/projects/p/git"), 30 * SECOND);
		equal(requestTimeoutMs("GET", "/api/v1/projects/p/files/export/pdf/a.md"), 30 * SECOND);
		equal(requestTimeoutMs("GET", "/api/v1/projects/p/files/upload"), 30 * SECOND);
	});

	test("outlasts the limits of slow operations", () => {
		ok(requestTimeoutMs("GET", "/api/v1/projects/p/export/pdf/decks%2Fa.md") > 2 * MINUTE);
		ok(requestTimeoutMs("POST", "/api/v1/projects/p/git/pull") > 9 * MINUTE);
		ok(requestTimeoutMs("POST", "/api/v1/projects/p/git/push") > 9 * MINUTE);
		ok(requestTimeoutMs("PUT", "/api/v1/projects/p/git") > 3 * MINUTE);
		ok(requestTimeoutMs("POST", "/mcp") > 9 * MINUTE);
		equal(requestTimeoutMs("POST", "/api/v1/projects/import"), 5 * MINUTE);
		equal(requestTimeoutMs("POST", "/api/v1/projects/p/files/upload"), 5 * MINUTE);
	});
});
