import { after, before, describe, test } from "node:test";
import { deepEqual, equal } from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { AddressInfo } from "node:net";
import { once } from "node:events";
import { serve, type ServerType } from "@hono/node-server";
import { Hono } from "hono";
import { MessageType } from "@hocuspocus/server";
import { WebSocket, WebSocketServer } from "ws";

let tempDir: string;
let server: ServerType;
let wss: WebSocketServer;
let collabUrl: string;
let collabRoute: typeof import("./collab.ts");
let collab: typeof import("../../collab/hocuspocus.ts");

function encodeVarString(value: string): number[] {
	const bytes = [...new TextEncoder().encode(value)];
	if (bytes.length >= 128) {
		throw new Error("Test helper only encodes short strings");
	}
	return [bytes.length, ...bytes];
}

/** A Hocuspocus authentication message for one document. */
function authMessage(documentName: string): Uint8Array {
	const tokenSubmessage = 0;
	return new Uint8Array([
		...encodeVarString(documentName),
		MessageType.Auth,
		tokenSubmessage,
		...encodeVarString(""),
	]);
}

async function openSocket(): Promise<{ socket: WebSocket; messages: Uint8Array[] }> {
	const socket = new WebSocket(collabUrl);
	const messages: Uint8Array[] = [];
	socket.on("message", (data: Buffer) => messages.push(new Uint8Array(data)));
	await once(socket, "open");
	return { socket, messages };
}

async function closeEvent(socket: WebSocket): Promise<{ code: number; reason: string }> {
	const [code, reason] = (await once(socket, "close")) as [number, Buffer];
	return { code, reason: reason.toString() };
}

before(async () => {
	tempDir = await mkdtemp(join(tmpdir(), "marp-test-collab-route-"));
	process.env.DATA_PATH = tempDir;
	process.env.AUTH_SECRET = "collab-route-test-secret";
	collabRoute = await import("./collab.ts");
	collab = await import("../../collab/hocuspocus.ts");

	const app = new Hono().route("/collab", collabRoute.default);
	wss = new WebSocketServer({ noServer: true });
	server = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1", websocket: { server: wss } });
	await once(server, "listening");
	const { port } = server.address() as AddressInfo;
	collabUrl = `ws://127.0.0.1:${port}/collab`;
});

after(async () => {
	for (const client of wss.clients) {
		client.terminate();
	}
	await new Promise<void>((resolve) => server.close(() => resolve()));
	await rm(tempDir, { recursive: true, force: true });
	delete process.env.DATA_PATH;
	delete process.env.AUTH_SECRET;
});

describe("collab WebSocket route", () => {
	test("accepts only binary frames", () => {
		const bytes = new Uint8Array([1, 2, 3]);
		deepEqual(collabRoute.binaryFrameData(bytes.buffer), bytes);
		equal(collabRoute.binaryFrameData(bytes), bytes);
		equal(collabRoute.binaryFrameData("text"), null);
	});

	test("closes the connection with a policy violation on a text frame", async () => {
		const { socket } = await openSocket();
		const closed = closeEvent(socket);
		socket.send("not a collab message");

		deepEqual(await closed, {
			code: collabRoute.POLICY_VIOLATION_CLOSE_CODE,
			reason: "Binary messages only",
		});
	});

	test("closes the connection after repeated denied documents", async () => {
		const { socket } = await openSocket();
		const closed = closeEvent(socket);
		for (let index = 0; index < collab.MAX_ACCESS_DENIALS_PER_CONNECTION; index += 1) {
			socket.send(authMessage(`project/denied/${index}.md`));
		}

		deepEqual(await closed, {
			code: collabRoute.POLICY_VIOLATION_CLOSE_CODE,
			reason: "Too many denied documents",
		});
	});

	test("keeps the connection open below the denial limit", async () => {
		const { socket, messages } = await openSocket();
		const deniedDocuments = collab.MAX_ACCESS_DENIALS_PER_CONNECTION - 1;
		for (let index = 0; index < deniedDocuments; index += 1) {
			socket.send(authMessage(`project/denied/${index}.md`));
		}
		while (messages.length < deniedDocuments) {
			await once(socket, "message");
		}

		equal(socket.readyState, WebSocket.OPEN);
		socket.close();
		await once(socket, "close");
	});
});
