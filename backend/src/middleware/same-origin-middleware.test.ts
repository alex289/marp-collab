import { describe, test } from "node:test";
import { equal } from "node:assert/strict";
import { Hono } from "hono";
import { sameOriginMiddleware } from "./same-origin-middleware.ts";

describe("sameOriginMiddleware", () => {
	const app = new Hono();
	app.use("/api/*", sameOriginMiddleware("https://slides.example.com/"));
	app.all("/api/v1/thing", (c) => c.json({ ok: true }));

	const request = (method: string, headers: Record<string, string> = {}) =>
		app.request("/api/v1/thing", { method, headers });

	test("allows reads from anywhere", async () => {
		equal((await request("GET", { Origin: "https://evil.example" })).status, 200);
	});

	test("allows writes from the app origin and from non-browser clients", async () => {
		equal((await request("POST", { Origin: "https://slides.example.com" })).status, 200);
		equal((await request("DELETE")).status, 200);
		equal((await request("PUT", { "Sec-Fetch-Site": "same-origin" })).status, 200);
	});

	test("blocks cross-origin writes", async () => {
		equal((await request("POST", { Origin: "https://evil.example" })).status, 403);
		equal((await request("POST", { Origin: "null" })).status, 403);
		equal((await request("PATCH", { "Sec-Fetch-Site": "same-site" })).status, 403);
	});

	test("blocks cross-origin WebSocket upgrades", async () => {
		equal(
			(await request("GET", { Upgrade: "websocket", Origin: "https://sub.slides.example.com" }))
				.status,
			403,
		);
		equal(
			(await request("GET", { Upgrade: "websocket", Origin: "https://slides.example.com" })).status,
			200,
		);
	});
});
