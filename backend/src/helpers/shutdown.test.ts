import { afterEach, beforeEach, describe, mock, test } from "node:test";
import { deepEqual, equal, match, ok, rejects } from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { Agent, createServer, get, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hocuspocus } from "@hocuspocus/server";
import { WebSocket, WebSocketServer } from "ws";
import { logger } from "./logger.ts";
import { createShutdown, type ShutdownOptions, type ShutdownResources } from "./shutdown.ts";

function fakeResources(steps: string[], overrides: Partial<ShutdownResources> = {}) {
	return {
		httpServer: {
			close(callback?: (error?: Error) => void) {
				steps.push("http");
				callback?.();
				return this as Server;
			},
			closeIdleConnections: mock.fn(),
			closeAllConnections: mock.fn(),
		},
		webSocketServer: {
			clients: new Set<WebSocket>(),
			close(callback?: (error?: Error) => void) {
				steps.push("websocket");
				callback?.();
			},
		},
		collabServer: {
			destroy() {
				steps.push("collab");
				return Promise.resolve();
			},
		},
		database: {
			close() {
				steps.push("database");
				return this as never;
			},
		},
		...overrides,
	} satisfies ShutdownResources;
}

beforeEach(() => {
	for (const level of ["info", "warn", "error"] as const) {
		mock.method(logger, level, () => undefined);
	}
});

afterEach(() => {
	mock.restoreAll();
});

describe("shutdown sequence", () => {
	test("closes connections, then documents, then the database, and exits with 0", async () => {
		const steps: string[] = [];
		await createShutdown(fakeResources(steps), {
			exit: (code) => steps.push(`exit ${code}`),
		})("SIGTERM");
		deepEqual(steps, ["websocket", "http", "collab", "database", "exit 0"]);
	});

	test("waits for documents to be stored before closing the database", async () => {
		const steps: string[] = [];
		const stored = Promise.withResolvers<void>();
		const destroying = Promise.withResolvers<void>();
		const shutdown = createShutdown(
			fakeResources(steps, {
				collabServer: {
					destroy() {
						destroying.resolve();
						return stored.promise;
					},
				},
			}),
			{ exit: (code) => steps.push(`exit ${code}`) },
		)("SIGTERM");
		await destroying.promise;
		await new Promise((resolve) => setImmediate(resolve));
		deepEqual(steps, ["websocket", "http"]);
		stored.resolve();
		await shutdown;
		deepEqual(steps, ["websocket", "http", "database", "exit 0"]);
	});

	test("runs once when more signals arrive", async () => {
		const steps: string[] = [];
		const shutdown = createShutdown(fakeResources(steps), {
			exit: (code) => steps.push(`exit ${code}`),
		});
		await Promise.all([shutdown("SIGTERM"), shutdown("SIGINT"), shutdown("SIGTERM")]);
		await shutdown("SIGINT");
		deepEqual(steps, ["websocket", "http", "collab", "database", "exit 0"]);
	});

	const failures: Record<string, Partial<ShutdownResources>> = {
		http: {
			httpServer: {
				close(callback) {
					callback?.(new Error("http failed"));
					return this as Server;
				},
				closeIdleConnections: mock.fn(),
				closeAllConnections: mock.fn(),
			},
		},
		websocket: {
			webSocketServer: {
				clients: new Set(),
				close: (callback) => callback?.(new Error("websocket failed")),
			},
		},
		collab: { collabServer: { destroy: () => Promise.reject(new Error("collab failed")) } },
		database: {
			database: {
				close() {
					throw new Error("database failed");
				},
			},
		},
	};
	for (const [failing, overrides] of Object.entries(failures)) {
		test(`runs the other steps and exits with 1 when ${failing} fails`, async () => {
			const steps: string[] = [];
			const loggedErrors = mock.method(logger, "error", () => undefined);
			await createShutdown(fakeResources(steps, overrides), {
				exit: (code) => steps.push(`exit ${code}`),
			})("SIGTERM");
			deepEqual(steps, [
				...["websocket", "http", "collab", "database"].filter((step) => step !== failing),
				"exit 1",
			]);
			equal(loggedErrors.mock.callCount(), 1);
		});
	}

	test("forces exit with 1 when a step hangs", async () => {
		const steps: string[] = [];
		const exited = Promise.withResolvers<number>();
		void createShutdown(
			fakeResources(steps, {
				collabServer: { destroy: () => Promise.withResolvers<void>().promise },
			}),
			{ exit: exited.resolve, forceExitMs: 20 },
		)("SIGTERM");
		const keepAlive = setTimeout(() => undefined, 5_000);
		equal(await exited.promise, 1);
		clearTimeout(keepAlive);
		deepEqual(steps, ["websocket", "http"]);
	});

	test("does not force exit after a completed shutdown", async () => {
		mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
		try {
			const codes: number[] = [];
			await createShutdown(fakeResources([]), { exit: (code) => codes.push(code) })("SIGTERM");
			mock.timers.tick(60_000);
			deepEqual(codes, [0]);
		} finally {
			mock.timers.reset();
		}
	});

	test("stores edits that are still waiting for the debounce", async () => {
		const steps: string[] = [];
		const collabServer = new Hocuspocus({
			quiet: true,
			debounce: 60_000,
			maxDebounce: 60_000,
			async onStoreDocument({ document }) {
				await new Promise((resolve) => setTimeout(resolve, 20));
				steps.push(`stored ${document.getText("content").toJSON()}`);
			},
		});
		const connection = await collabServer.openDirectConnection("deck");
		await connection.transact((document) => document.getText("content").insert(0, "# Deck"));
		await connection.disconnect({ unloadImmediately: false });
		equal(steps.length, 0);

		await createShutdown(fakeResources(steps, { collabServer }), {
			exit: (code) => steps.push(`exit ${code}`),
		})("SIGTERM");
		deepEqual(steps, ["websocket", "http", "stored # Deck", "database", "exit 0"]);
		equal(collabServer.getDocumentsCount(), 0);
	});
});

describe("open connections", () => {
	let httpServer: Server;
	let webSocketServer: WebSocketServer;
	let port: number;
	let requestReceived: PromiseWithResolvers<void>;
	let finishResponse: () => void;

	beforeEach(async () => {
		requestReceived = Promise.withResolvers();
		httpServer = createServer((_request, response) => {
			finishResponse = () => response.end("done");
			requestReceived.resolve();
		});
		webSocketServer = new WebSocketServer({ noServer: true });
		httpServer.on("upgrade", (request, socket, head) => {
			webSocketServer.handleUpgrade(request, socket, head, () => undefined);
		});
		httpServer.listen(0, "127.0.0.1");
		await once(httpServer, "listening");
		({ port } = httpServer.address() as AddressInfo);
	});

	afterEach(() => {
		for (const client of webSocketServer.clients) {
			client.terminate();
		}
		httpServer.closeAllConnections();
		httpServer.close();
	});

	async function shutDown(options: ShutdownOptions = {}) {
		const codes: number[] = [];
		await createShutdown(fakeResources([], { httpServer, webSocketServer }), {
			exit: (code) => codes.push(code),
			...options,
		})("SIGTERM");
		return codes;
	}

	test("finishes a running request, then closes its keep-alive connection", async () => {
		const agent = new Agent({ keepAlive: true });
		const responded = Promise.withResolvers<string>();
		get({ host: "127.0.0.1", port, agent }, async (response) => {
			responded.resolve((await response.setEncoding("utf8").toArray()).join(""));
		});
		await requestReceived.promise;
		const startedAt = performance.now();
		const shutdown = shutDown();
		await rejects(fetch(`http://127.0.0.1:${port}`));
		finishResponse();
		equal(await responded.promise, "done");
		deepEqual(await shutdown, [0]);
		ok(performance.now() - startedAt < 2_000);
		agent.destroy();
	});

	test("drops a request that outlasts the grace period", async () => {
		const response = fetch(`http://127.0.0.1:${port}`);
		const dropped = rejects(response);
		await requestReceived.promise;
		deepEqual(await shutDown({ httpGraceMs: 50 }), [0]);
		await dropped;
	});

	test("tells WebSocket clients that the server is going away", async () => {
		const client = new WebSocket(`ws://127.0.0.1:${port}`);
		await once(client, "open");
		const closed = once(client, "close");
		deepEqual(await shutDown(), [0]);
		equal((await closed)[0], 1001);
	});

	test("terminates WebSocket clients that do not answer", async () => {
		const client = new WebSocket(`ws://127.0.0.1:${port}`);
		await once(client, "open");
		client.pause();
		deepEqual(await shutDown({ webSocketGraceMs: 50 }), [0]);
		equal(webSocketServer.clients.size, 0);
		client.terminate();
	});
});

describe("app process", { concurrency: true }, () => {
	for (const signal of ["SIGTERM", "SIGINT"] as const) {
		test(`the app exits with 0 and closes the database on ${signal}`, async () => {
			const dataPath = await mkdtemp(join(tmpdir(), "marp-test-shutdown-"));
			const app = spawn(process.execPath, [join(import.meta.dirname, "../app.ts")], {
				env: {
					...process.env,
					NODE_ENV: "development",
					DATA_PATH: dataPath,
					PORT: "0",
					HOSTNAME: "127.0.0.1",
					AUTH_SECRET: "shutdown-test-secret-with-at-least-32-characters",
					LOG_LEVEL: "info",
				},
				stdio: ["ignore", "pipe", "inherit"],
			});
			try {
				const exited = once(app, "exit");
				let output = "";
				const listening = Promise.withResolvers<void>();
				app.stdout.setEncoding("utf8").on("data", (chunk: string) => {
					output += chunk;
					if (output.includes("Listening on")) {
						listening.resolve();
					}
				});
				const outputEnded = once(app.stdout, "end");
				await Promise.race([
					listening.promise,
					exited.then(() => Promise.reject(new Error(`The app did not start: ${output}`))),
				]);
				const wal = join(dataPath, "db.sqlite-wal");
				ok(existsSync(wal));

				app.kill(signal);
				deepEqual(await exited, [0, null]);
				await outputEnded;
				match(output, new RegExp(`Received ${signal}`));
				match(output, /Shutdown complete/);
				equal(existsSync(wal), false);
			} finally {
				app.kill("SIGKILL");
				await rm(dataPath, { recursive: true, force: true });
			}
		});
	}
});
