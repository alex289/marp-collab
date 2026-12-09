import { describe, test, before, after } from "node:test";
import { ok, equal, match } from "node:assert";
import { execFileSync } from "node:child_process";

describe("logger", () => {
	before(() => {
		process.env.LOG_LEVEL = "warn";
	});

	after(() => {
		delete process.env.LOG_LEVEL;
	});

	test("respects LOG_LEVEL env var", async () => {
		const { logger } = await import("./logger.ts");
		equal(logger.level, "warn");
	});

	test("exposes all pino log-level methods", async () => {
		const { logger } = await import("./logger.ts");
		ok(typeof logger.trace === "function");
		ok(typeof logger.debug === "function");
		ok(typeof logger.info === "function");
		ok(typeof logger.warn === "function");
		ok(typeof logger.error === "function");
		ok(typeof logger.fatal === "function");
		ok(typeof logger.child === "function");
	});

	test("child() returns a child logger that inherits parent level", async () => {
		const { logger } = await import("./logger.ts");
		const child = logger.child({ component: "test" });
		ok(typeof child.info === "function");
		ok(typeof child.error === "function");
		equal(child.level, logger.level);
	});

	test("writes readable logs to piped stdout in production", () => {
		const loggerUrl = new URL("./logger.ts", import.meta.url);
		const env = { ...process.env };
		delete env.NO_COLOR;
		const output = execFileSync(
			process.execPath,
			[
				"--input-type=module",
				"--eval",
				`
					import { logger } from ${JSON.stringify(loggerUrl.href)};
					logger.info({ projectId: "test-project" }, "Project loaded");
					logger.error(new Error("Example failure"), "Project load failed");
				`,
			],
			{
				encoding: "utf8",
				env: { ...env, NODE_ENV: "production", LOG_LEVEL: "info", FORCE_COLOR: "1" },
			},
		);
		match(
			output,
			/^\[\d{4}-\d{2}-\d{2}T[\d:.]+Z\] INFO: Project loaded\n\s+projectId: "test-project"/m,
		);
		match(output, /ERROR: Project load failed\n[\s\S]*Error: Example failure\n\s+at /);
		equal(output.includes("\u001b"), false);
	});
});
