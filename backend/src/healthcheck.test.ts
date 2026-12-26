import { after, before, test } from "node:test";
import { equal } from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { healthUrl, isHealthy } from "./healthcheck.ts";

let server: Server;
let port: number;
let respond: RequestListener;

const respondWith =
	(status: number, body: string): RequestListener =>
	(_request, response) => {
		response.writeHead(status, { "content-type": "application/json" }).end(body);
	};

before(async () => {
	server = createServer((request, response) => respond(request, response));
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	({ port } = server.address() as AddressInfo);
});

after(() => {
	server.closeAllConnections();
	server.close();
});

const probe = (timeoutMs?: number) =>
	isHealthy(healthUrl({ HOSTNAME: "127.0.0.1", PORT: String(port) }), timeoutMs);

const runEntrypoint = () =>
	new Promise<number | string | null | undefined>((resolve) => {
		execFile(
			process.execPath,
			[join(import.meta.dirname, "healthcheck.ts")],
			{ env: { ...process.env, HOSTNAME: "127.0.0.1", PORT: String(port) } },
			(error) => resolve(error ? error.code : 0),
		);
	});

test("targets the address the server binds to", () => {
	equal(healthUrl({}), "http://127.0.0.1:8787/api/v1/health");
	equal(
		healthUrl({ HOSTNAME: "ad42f6b24840", PORT: "8090" }),
		"http://ad42f6b24840:8090/api/v1/health",
	);
	equal(healthUrl({ HOSTNAME: "::" }), "http://[::]:8787/api/v1/health");
});

test("accepts only a successful response with ok: true", async () => {
	respond = respondWith(200, '{"ok":true}');
	equal(await probe(), true);

	for (const [status, body] of [
		[503, '{"ok":false}'],
		[503, '{"ok":true}'],
		[200, '{"ok":false}'],
		[200, "null"],
		[200, "<html></html>"],
	] as const) {
		respond = respondWith(status, body);
		equal(await probe(), false, `${status} ${body}`);
	}
});

test("fails when the server does not answer in time", async () => {
	respond = () => undefined;
	equal(await probe(50), false);
});

test("fails when nothing is listening", async () => {
	const unused = createServer();
	await new Promise<void>((resolve) => unused.listen(0, "127.0.0.1", resolve));
	const { port: closedPort } = unused.address() as AddressInfo;
	await new Promise((resolve) => unused.close(resolve));

	equal(await isHealthy(`http://127.0.0.1:${closedPort}/api/v1/health`), false);
});

test("the entrypoint exits 0 when healthy and 1 when unhealthy", async () => {
	respond = respondWith(200, '{"ok":true}');
	equal(await runEntrypoint(), 0);

	respond = respondWith(503, '{"ok":false}');
	equal(await runEntrypoint(), 1);
});
