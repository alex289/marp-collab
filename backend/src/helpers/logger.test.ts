import { describe, test, before, after } from "node:test";
import { ok, equal, match, deepEqual } from "node:assert";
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

	test("escapes line breaks in messages and error messages", async () => {
		const { escapeLineBreaks, serializeError } = await import("./logger.ts");
		equal(
			escapeLineBreaks("a\nb\r\nc\rd\u2028e\u2029f\u0085g"),
			"a\\nb\\r\\nc\\rd\\u2028e\\u2029f\\u0085g",
		);

		const cause = new Error("inner\nline");
		const error = new Error("outer\nline\u2028more", { cause });
		const serialized = serializeError(error) as { message: string; stack: string };
		equal(serialized.message, "outer\nline\\u2028more: inner\nline");
		const stackLines = serialized.stack.split("\n");
		equal(stackLines[0], "Error: outer\\nline\\u2028more");
		ok(stackLines.includes("caused by: Error: inner\\nline"));
		ok(stackLines.slice(1).some((line) => /^\s+at /.test(line)));

		deepEqual(serializeError("not an error"), "not an error");

		// `$&` in a replacement string would put the unescaped message back.
		const dollar = serializeError(new Error("a$&\nb")) as { stack: string };
		equal(dollar.stack.split("\n")[0], "Error: a$&\\nb");
	});

	test("never throws while serializing unusual errors", async () => {
		const { serializeError } = await import("./logger.ts");
		ok(serializeError(new AggregateError([null, "text", new Error("x")], "many")));

		const getterError = new Error("getter");
		Object.defineProperty(getterError, "boom", {
			enumerable: true,
			get() {
				throw new Error("getter failed");
			},
		});
		ok(serializeError(getterError));

		const cyclic: unknown[] = [];
		const aggregate = new AggregateError(cyclic, "cyclic");
		cyclic.push(aggregate);
		ok(serializeError(aggregate));
	});

	test("user input cannot start a new log line", () => {
		const loggerUrl = new URL("./logger.ts", import.meta.url);
		const forged = "x\n[2026-01-01T00:00:00.000Z] INFO: forged\r\nforged\u2028forged\u2029forged";
		const output = execFileSync(
			process.execPath,
			[
				"--input-type=module",
				"--eval",
				`
					import { logger } from ${JSON.stringify(loggerUrl.href)};
					const forged = ${JSON.stringify(forged)};
					logger.error(new Error(forged));
					logger.warn({ err: new Error(forged) });
					logger.warn({ err: new Error(forged) }, "Project import failed");
					logger.error(new Error("outer", { cause: new Error(forged) }), forged);
					logger.info("Uploaded %s", forged);
					logger.info({ name: forged }, "named");
				`,
			],
			{
				encoding: "utf8",
				env: { ...process.env, NODE_ENV: "production", LOG_LEVEL: "info" },
			},
		);

		const lines = output.split("\n").filter((line) => line !== "");
		ok(lines.length > 6);
		for (const line of lines) {
			ok(/^(\[\d{4}-\d{2}-\d{2}T[\d:.]+Z\] [A-Z]+|\s)/.test(line), `Unexpected log line: ${line}`);
			ok(!/[\r\u2028\u2029]/.test(line), `Raw line separator in: ${line}`);
		}
		match(
			output,
			/ERROR: x\\n\[2026-01-01T00:00:00\.000Z\] INFO: forged\\r\\nforged\\u2028forged\\u2029forged\n/,
		);
		match(output, /INFO: Uploaded x\\n/);
		// Stack frames still print on their own indented lines.
		match(output, /Error: x\\n\[2026[^\n]*\n\s+at /);
	});
});
