import { describe, test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { auditLog, createRepeatFilter, errorCode, urlWithoutCredentials } from "./audit-log.ts";
import { captureAuditEvents } from "./capture-audit-events.ts";

describe("audit log", () => {
	test("logs successes at info with only the given fields", (t) => {
		const events = captureAuditEvents(t);
		auditLog({
			event: "project.created",
			outcome: "success",
			actorUserId: "user-1",
			targetType: "project",
			targetId: "project-1",
			ip: undefined,
			detail: { template: "default", missing: undefined },
		});
		deepEqual(events, [
			{
				level: "info",
				audit: true,
				event: "project.created",
				outcome: "success",
				actorUserId: "user-1",
				targetType: "project",
				targetId: "project-1",
				detail: { template: "default" },
			},
		]);
	});

	test("logs failures and revocations at warn", (t) => {
		const events = captureAuditEvents(t);
		auditLog({ event: "auth.failed", outcome: "failure" });
		auditLog({ event: "auth.session.revoked", outcome: "success" });
		auditLog({ event: "project.collaborator.removed", outcome: "success" });
		deepEqual(
			events.map((event) => event.level),
			["warn", "warn", "warn"],
		);
	});

	test("prints values with line breaks and control characters on one line", () => {
		const moduleUrl = new URL("./audit-log.ts", import.meta.url).href;
		const output = execFileSync(
			process.execPath,
			[
				"--input-type=module",
				"--eval",
				`
					import { auditLog } from ${JSON.stringify(moduleUrl)};
					auditLog({
						event: "auth.failed",
						outcome: "failure",
						detail: { path: "/a\\nb\\u2028c\\u0085d\\u009b31m" },
					});
				`,
			],
			{ encoding: "utf8", env: { ...process.env, LOG_LEVEL: "info" } },
		);
		// oxlint-disable-next-line no-control-regex -- these must not reach the terminal.
		equal(/[\r\u2028\u2029\u0080-\u009f\u001b]/.test(output), false);
		const pathLine = output.split("\n").find((line) => line.includes("path"));
		ok(pathLine?.includes("31m"), output);
	});

	test("shortens overlong values", (t) => {
		const events = captureAuditEvents(t);
		auditLog({ event: "auth.failed", outcome: "failure", detail: { path: "x".repeat(10_000) } });
		equal((events[0]!.detail as { path: string }).path.length, 512);
	});

	test("removes user info, query and fragment from URLs", () => {
		equal(
			urlWithoutCredentials("https://user:secret@git.example.com:8443/a/b.git?token=secret#secret"),
			"https://git.example.com:8443/a/b.git",
		);
		equal(urlWithoutCredentials("secret"), "invalid-url");
	});

	test("accepts only plain error codes", () => {
		equal(errorCode("access_denied"), "access_denied");
		equal(errorCode("access denied: secret"), undefined);
		equal(errorCode("x".repeat(65)), undefined);
		equal(errorCode(401), undefined);
	});

	test("reports a repeated key once per window and forgets the oldest keys", () => {
		const isRepeated = createRepeatFilter(1000, 2);
		equal(isRepeated("a", 0), false);
		equal(isRepeated("a", 999), true);
		equal(isRepeated("a", 1000), false);
		equal(isRepeated("b", 1001), false);
		equal(isRepeated("c", 1002), false);
		equal(isRepeated("b", 1003), true);
		equal(isRepeated("a", 1004), false);
	});
});
