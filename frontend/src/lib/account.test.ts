import { deepEqual, equal } from "node:assert/strict";
import { describe, test } from "node:test";
import {
	describeUserAgent,
	formatBytes,
	formatTimeAgo,
	getClientHost,
	getStorageLevel,
} from "./account.ts";

describe("formatBytes", () => {
	const cases: Array<[bytes: number, expected: string]> = [
		[-1, "0 B"],
		[0, "0 B"],
		[1023, "1023 B"],
		[1024, "1 KB"],
		[1536, "1.5 KB"],
		[1024 ** 2 - 1, "1 MB"],
		[5120 * 1024 ** 2, "5 GB"],
		[5000 * 1024 ** 4, "5000 TB"],
	];
	for (const [bytes, expected] of cases) {
		test(`formats ${bytes} as ${expected}`, () => equal(formatBytes(bytes), expected));
	}
});

test("getStorageLevel warns before the limit is reached", () => {
	deepEqual(
		[0, 74, 75, 89, 90, 120].map((used) => getStorageLevel(used, 100)),
		["ok", "ok", "high", "high", "critical", "critical"],
	);
});

describe("describeUserAgent", () => {
	const cases: Array<[userAgent: string | null, label: string, isMobile: boolean]> = [
		[
			"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
			"Chrome on Windows",
			false,
		],
		[
			"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0",
			"Edge on Windows",
			false,
		],
		[
			"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
			"Safari on macOS",
			false,
		],
		[
			"Mozilla/5.0 (X11; Linux x86_64; rv:143.0) Gecko/20100101 Firefox/143.0",
			"Firefox on Linux",
			false,
		],
		[
			"Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
			"Safari on iOS",
			true,
		],
		[
			"Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/140.0 Mobile/15E148 Safari/604.1",
			"Chrome on iOS",
			true,
		],
		[
			"Mozilla/5.0 (Linux; Android 15; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36",
			"Samsung Internet on Android",
			true,
		],
		["curl/8.5.0", "Unknown device", false],
		["", "Unknown device", false],
		[null, "Unknown device", false],
	];
	for (const [userAgent, label, isMobile] of cases) {
		test(`recognizes ${label} from ${userAgent?.slice(0, 40) ?? "null"}`, () => {
			deepEqual(describeUserAgent(userAgent), { label, isMobile });
		});
	}
});

test("formats how long ago something happened", () => {
	const now = Date.parse("2026-06-15T12:00:00.000Z");
	const cases: Array<[value: string, expected: string]> = [
		["2026-06-15T12:00:30.000Z", "just now"],
		["2026-06-15T11:59:30.000Z", "just now"],
		["2026-06-15T11:55:00.000Z", "5 minutes ago"],
		["2026-06-15T09:30:00.000Z", "2 hours ago"],
		["2026-06-14T11:00:00.000Z", "yesterday"],
		["2026-06-05T12:00:00.000Z", "10 days ago"],
		["2026-04-10T12:00:00.000Z", "2 months ago"],
		["2024-06-01T12:00:00.000Z", "2 years ago"],
	];
	for (const [value, expected] of cases) {
		equal(formatTimeAgo(value, now), expected);
	}
});

test("takes the client host from its website, then from a URL client ID", () => {
	equal(getClientHost({ clientId: "abc", uri: "https://claude.ai/about" }), "claude.ai");
	equal(
		getClientHost({ clientId: "https://app.example:8443/c.json", uri: null }),
		"app.example:8443",
	);
	equal(getClientHost({ clientId: "https://app.example/c.json", uri: "nonsense" }), "app.example");
	equal(getClientHost({ clientId: "abc", uri: null }), null);
});
