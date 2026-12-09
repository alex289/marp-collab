import { describe, test } from "node:test";
import { deepEqual, equal } from "node:assert/strict";
import { EventEmitter } from "node:events";
import { MessageType } from "@hocuspocus/server";
import { attachCollabHeartbeat, isHocuspocusPongMessage } from "./heartbeat.ts";

function createFakeSocket() {
	const emitter = new EventEmitter();
	const sent: Uint8Array[] = [];
	let pingCount = 0;
	let terminated = false;
	let closed = false;

	const socket = {
		readyState: 1,
		OPEN: 1,
		ping() {
			pingCount += 1;
		},
		send(data: Uint8Array) {
			sent.push(data);
		},
		terminate() {
			terminated = true;
			socket.readyState = 3;
		},
		close() {
			closed = true;
			socket.readyState = 3;
		},
		on(event: "pong", listener: () => void) {
			emitter.on(event, listener);
		},
		off(event: "pong", listener: () => void) {
			emitter.off(event, listener);
		},
		emitPong() {
			emitter.emit("pong");
		},
		get pingCount() {
			return pingCount;
		},
		get sent() {
			return sent;
		},
		get terminated() {
			return terminated;
		},
		get closed() {
			return closed;
		},
		get pongListenerCount() {
			return emitter.listenerCount("pong");
		},
	};

	return socket;
}

describe("collab WebSocket heartbeat", () => {
	test("recognizes single-byte Hocuspocus Pong frames only", () => {
		equal(isHocuspocusPongMessage(new Uint8Array([MessageType.Pong])), true);
		equal(isHocuspocusPongMessage(new Uint8Array([MessageType.Ping])), false);
		equal(isHocuspocusPongMessage(new Uint8Array([MessageType.Pong, 0])), false);
		equal(isHocuspocusPongMessage(new Uint8Array([])), false);
	});

	test("touches the connection on WebSocket pong and application Pong without terminating", (t) => {
		t.mock.timers.enable({ apis: ["setInterval"] });
		const socket = createFakeSocket();
		let touches = 0;
		const heartbeat = attachCollabHeartbeat(socket, { touch: () => (touches += 1) }, 1_000);

		try {
			// Before any client message, only protocol ping is sent.
			t.mock.timers.tick(1_000);
			equal(socket.pingCount, 1);
			equal(socket.sent.length, 0);

			socket.emitPong();
			equal(touches, 1);

			// After client traffic begins, both protocol ping and Hocuspocus Ping are sent.
			heartbeat.recordMessage();
			t.mock.timers.tick(1_000);
			equal(socket.pingCount, 2);
			equal(socket.sent.length, 1);
			deepEqual(socket.sent[0], new Uint8Array([MessageType.Ping]));

			heartbeat.recordPong();
			equal(touches, 2);

			t.mock.timers.tick(1_000);
			equal(socket.terminated, false);
			equal(socket.pingCount, 3);
		} finally {
			heartbeat.stop();
			equal(socket.pongListenerCount, 0);
		}
	});

	test("terminates sockets that miss an entire heartbeat interval", (t) => {
		t.mock.timers.enable({ apis: ["setInterval"] });
		const socket = createFakeSocket();
		let touches = 0;
		const heartbeat = attachCollabHeartbeat(socket, { touch: () => (touches += 1) }, 1_000);

		try {
			t.mock.timers.tick(1_000);
			equal(socket.pingCount, 1);
			equal(socket.terminated, false);

			t.mock.timers.tick(1_000);
			equal(socket.terminated, true);
			equal(touches, 0);
			equal(socket.pongListenerCount, 0);
		} finally {
			heartbeat.stop();
		}
	});
});
