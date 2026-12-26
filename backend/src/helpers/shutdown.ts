import type { Server } from "node:http";
import type { Hocuspocus } from "@hocuspocus/server";
import type { Database } from "better-sqlite3";
import type { WebSocketServer } from "ws";
import { logger } from "./logger.ts";

// Docker kills the container ten seconds after SIGTERM by default.
const FORCE_EXIT_MS = 8_000;
const HTTP_GRACE_MS = 3_000;
// Open WebSockets also hold the HTTP server open, so their limit must be the shorter one.
const WEBSOCKET_GRACE_MS = 2_000;
const IDLE_CONNECTION_CHECK_MS = 50;
const GOING_AWAY_CLOSE_CODE = 1001;

export type ShutdownResources = {
	httpServer: Pick<Server, "close" | "closeIdleConnections" | "closeAllConnections">;
	webSocketServer: Pick<WebSocketServer, "clients" | "close">;
	collabServer: Pick<Hocuspocus, "destroy">;
	database: Pick<Database, "close">;
};

export type ShutdownOptions = {
	exit?: (code: number) => void;
	forceExitMs?: number;
	httpGraceMs?: number;
	webSocketGraceMs?: number;
};

async function closeHttpServer(
	server: ShutdownResources["httpServer"],
	graceMs: number,
): Promise<void> {
	const { promise, resolve, reject } = Promise.withResolvers<void>();
	server.close((error) => (error ? reject(error) : resolve()));
	// A connection busy during close() would otherwise stay open until its keep-alive timeout.
	const idleTimer = setInterval(() => server.closeIdleConnections(), IDLE_CONNECTION_CHECK_MS);
	const graceTimer = setTimeout(() => {
		logger.warn("Closing HTTP connections that are still busy");
		server.closeAllConnections();
		// closeAllConnections() skips sockets that are being upgraded, so close() may never finish.
		resolve();
	}, graceMs);
	try {
		await promise;
	} finally {
		clearInterval(idleTimer);
		clearTimeout(graceTimer);
	}
}

async function closeWebSocketServer(
	server: ShutdownResources["webSocketServer"],
	graceMs: number,
): Promise<void> {
	const { promise, resolve, reject } = Promise.withResolvers<void>();
	server.close((error) => (error ? reject(error) : resolve()));
	for (const client of server.clients) {
		client.close(GOING_AWAY_CLOSE_CODE, "Server is shutting down");
	}
	const graceTimer = setTimeout(() => {
		for (const client of server.clients) {
			client.terminate();
		}
	}, graceMs);
	try {
		await promise;
	} finally {
		clearTimeout(graceTimer);
	}
}

export function createShutdown(
	{ httpServer, webSocketServer, collabServer, database }: ShutdownResources,
	{
		exit = (code) => process.exit(code),
		forceExitMs = FORCE_EXIT_MS,
		httpGraceMs = HTTP_GRACE_MS,
		webSocketGraceMs = WEBSOCKET_GRACE_MS,
	}: ShutdownOptions = {},
): (signal: NodeJS.Signals) => Promise<void> {
	let started = false;

	return async (signal) => {
		if (started) {
			return;
		}
		started = true;
		logger.info(`Received ${signal}, shutting down`);

		const forceExitTimer = setTimeout(() => {
			logger.error("Shutdown timed out, forcing exit");
			exit(1);
		}, forceExitMs);
		forceExitTimer.unref();

		let exitCode = 0;
		const runStep = async (step: string, close: () => unknown) => {
			try {
				await close();
			} catch (error) {
				exitCode = 1;
				logger.error({ err: error, step }, "Shutdown step failed");
			}
		};

		// Hocuspocus closes documents but not their sockets, so a connected client could reopen a
		// document and edit it after the flush.
		await Promise.all([
			runStep("websocket", () => closeWebSocketServer(webSocketServer, webSocketGraceMs)),
			runStep("http", () => closeHttpServer(httpServer, httpGraceMs)),
		]);
		await runStep("collab", () => collabServer.destroy());
		await runStep("database", () => database.close());

		clearTimeout(forceExitTimer);
		logger.info("Shutdown complete");
		exit(exitCode);
	};
}

export function shutdownOnSignals(resources: ShutdownResources): void {
	const shutdown = createShutdown(resources);
	for (const signal of ["SIGTERM", "SIGINT"] as const) {
		process.on(signal, () => {
			// Applies if the event loop empties before the shutdown finishes; exit() overrides it.
			process.exitCode = 1;
			void shutdown(signal);
		});
	}
}
