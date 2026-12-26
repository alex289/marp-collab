import { describe, test } from "node:test";
import { equal } from "node:assert/strict";
import { Hono } from "hono";
import { headRequestMiddleware } from "./head-request-middleware.ts";

describe("headRequestMiddleware", () => {
	let cancelled = 0;
	const app = new Hono();
	app.use(headRequestMiddleware);
	app.get("/file", (c) => {
		const body = new ReadableStream({
			pull(controller) {
				controller.enqueue(new Uint8Array(1024));
			},
			cancel() {
				cancelled += 1;
			},
		});
		return c.body(body, 200, { "Content-Type": "image/png" });
	});

	test("releases the body of a HEAD response and keeps its headers", async () => {
		const response = await app.request("/file", { method: "HEAD" });
		equal(response.status, 200);
		equal(response.headers.get("content-type"), "image/png");
		equal(response.body, null);
		equal(cancelled, 1);
	});

	test("leaves GET responses readable", async () => {
		const response = await app.request("/file");
		const reader = response.body!.getReader();
		equal((await reader.read()).value?.byteLength, 1024);
		equal(cancelled, 1);
		await reader.cancel();
	});
});
