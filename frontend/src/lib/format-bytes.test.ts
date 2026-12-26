import { test } from "node:test";
import { equal } from "node:assert/strict";
import { formatBytes } from "./format-bytes.ts";

test("formats sizes with the largest fitting unit", () => {
	equal(formatBytes(0), "0 B");
	equal(formatBytes(1023), "1023 B");
	equal(formatBytes(1536), "1.5 KB");
	equal(formatBytes(5120 * 1024 * 1024), "5 GB");
	equal(formatBytes(1024 ** 5), "1024 TB");
});

test("moves to the next unit when rounding reaches it", () => {
	equal(formatBytes(1024 * 1024 - 1), "1 MB");
});
