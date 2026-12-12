import { describe, test } from "node:test";
import { equal, fail, ok } from "node:assert/strict";
import * as Y from "yjs";
import { DOCUMENT_CONTENT_KEY } from "../../../shared/collaboration.ts";
import { inspectUpdate, RejectedUpdateError, type UpdateSummary } from "./update-limits.ts";

const SEEDS = Array.from({ length: 40 }, (_, index) => index + 1);
const STEPS = 400;
const CHARACTERS = ["a", "b", " ", "\n", "#", "é", "😀", "漢"];

function random(seed: number) {
	let state = seed >>> 0;
	const next = () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let value = state;
		value = Math.imul(value ^ (value >>> 15), value | 1);
		value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
		return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
	};
	return {
		next,
		int: (max: number) => Math.floor(next() * max),
		chance: (probability: number) => next() < probability,
	};
}

type Random = ReturnType<typeof random>;

function countStructs(document: Y.Doc): number {
	let count = 0;
	for (const structs of document.store.clients.values()) {
		count += structs.length;
	}
	return count;
}

const textOf = (document: Y.Doc) => document.getText(DOCUMENT_CONTENT_KEY).toJSON();

/** Applies an update that passed inspection and checks it was fully integrated within its summary. */
function applyInspected(server: Y.Doc, update: Uint8Array, summary: UpdateSummary) {
	const structsBefore = countStructs(server);
	const lengthBefore = server.getText(DOCUMENT_CONTENT_KEY).length;
	Y.applyUpdate(server, update, "client");
	ok(!server.store.pendingStructs, "an inspected update left structs queued");
	ok(!server.store.pendingDs, "an inspected update left deletions queued");
	ok(countStructs(server) - structsBefore <= summary.structs, "more structs than reported");
	ok(
		server.getText(DOCUMENT_CONTENT_KEY).length - lengthBefore <= summary.insertedCharacters,
		"more text than reported",
	);
}

type Peer = { document: Y.Doc; undo: Y.UndoManager; outbox: Uint8Array[]; inbox: Uint8Array[] };

/** Editors that talk to one server, which checks every update before applying it. */
function session(rng: Random, peerCount: number) {
	const server = new Y.Doc();
	const peers: Peer[] = Array.from({ length: peerCount }, () => {
		const document = new Y.Doc();
		const text = document.getText(DOCUMENT_CONTENT_KEY);
		const peer: Peer = {
			document,
			undo: new Y.UndoManager(text, { captureTimeout: 0 }),
			outbox: [],
			inbox: [],
		};
		document.on("update", (update: Uint8Array, origin: unknown) => {
			if (origin !== "server") {
				peer.outbox.push(update);
			}
		});
		return peer;
	});

	const broadcast = (from: Peer | undefined, update: Uint8Array) => {
		for (const peer of peers) {
			if (peer !== from) {
				peer.inbox.push(update);
			}
		}
	};

	/** Returns false when the server asked the peer to resync. */
	const send = (from: Peer, update: Uint8Array): boolean => {
		let summary: UpdateSummary;
		try {
			summary = inspectUpdate(server, update);
		} catch (error) {
			if (error instanceof RejectedUpdateError) {
				return false;
			}
			throw error;
		}
		applyInspected(server, update, summary);
		broadcast(from, update);
		return true;
	};

	/** The Hocuspocus handshake: both sides send what the other lacks. Queued messages are lost. */
	const reconnect = (peer: Peer) => {
		peer.outbox.length = 0;
		peer.inbox.length = 0;
		const fromPeer = Y.encodeStateAsUpdate(peer.document, Y.encodeStateVector(server));
		if (!send(peer, fromPeer)) {
			fail("the server refused a handshake");
		}
		Y.applyUpdate(
			peer.document,
			Y.encodeStateAsUpdate(server, Y.encodeStateVector(peer.document)),
			"server",
		);
	};

	const edit = (peer: Peer) => {
		const text = peer.document.getText(DOCUMENT_CONTENT_KEY);
		const roll = rng.next();
		if (roll < 0.55 || text.length === 0) {
			let inserted = "";
			for (let count = 1 + rng.int(8); count > 0; count--) {
				inserted += CHARACTERS[rng.int(CHARACTERS.length)];
			}
			text.insert(rng.int(text.length + 1), inserted);
		} else if (roll < 0.85) {
			const index = rng.int(text.length);
			// Never split a surrogate pair, as CodeMirror wouldn't.
			const start = /[\uDC00-\uDFFF]/.test(text.toJSON()[index] ?? "") ? index - 1 : index;
			let length = 1 + rng.int(Math.min(10, text.length - start));
			if (/[\uD800-\uDBFF]/.test(text.toJSON()[start + length - 1] ?? "")) {
				length++;
			}
			text.delete(start, Math.min(length, text.length - start));
		} else if (roll < 0.93) {
			peer.undo.undo();
		} else {
			peer.undo.redo();
		}
	};

	const receive = (peer: Peer) => {
		const update = peer.inbox.shift();
		if (update) {
			Y.applyUpdate(peer.document, update, "server");
		}
	};

	const settle = () => {
		for (const peer of peers) {
			reconnect(peer);
		}
		for (const peer of peers) {
			reconnect(peer);
		}
		for (const peer of peers) {
			equal(textOf(peer.document), textOf(server));
		}
	};

	return { server, peers, send, reconnect, edit, receive, settle };
}

describe("update inspection under random editing", () => {
	test("accepts every update honest editors send in order", () => {
		for (const seed of SEEDS) {
			const rng = random(seed);
			const { peers, send, reconnect, edit, receive, settle } = session(rng, 3);
			try {
				for (let step = 0; step < STEPS; step++) {
					const peer = peers[rng.int(peers.length)]!;
					const roll = rng.next();
					if (roll < 0.5) {
						edit(peer);
					} else if (roll < 0.7) {
						const update = peer.outbox.shift();
						if (update && !send(peer, update)) {
							fail("the server refused an update sent in order");
						}
					} else if (roll < 0.95) {
						receive(peer);
					} else {
						reconnect(peer);
					}
				}
				settle();
			} catch (error) {
				throw new Error(`seed ${seed}: ${String(error)}`, { cause: error });
			}
		}
	});

	test("applies reordered or partial updates completely or asks for a resync", () => {
		let resyncs = 0;
		for (const seed of SEEDS) {
			const rng = random(seed);
			const { peers, send, reconnect, edit, receive, settle } = session(rng, 3);
			try {
				for (let step = 0; step < STEPS; step++) {
					const peer = peers[rng.int(peers.length)]!;
					const roll = rng.next();
					if (roll < 0.5) {
						edit(peer);
					} else if (roll < 0.7) {
						if (peer.outbox.length === 0) {
							continue;
						}
						// Out of order, and now and then lost.
						const [update] = peer.outbox.splice(rng.int(peer.outbox.length), 1);
						if (rng.chance(0.1)) {
							continue;
						}
						if (!send(peer, update!)) {
							resyncs++;
							reconnect(peer);
						}
					} else if (roll < 0.95) {
						receive(peer);
					} else {
						reconnect(peer);
					}
				}
				settle();
			} catch (error) {
				throw new Error(`seed ${seed}: ${String(error)}`, { cause: error });
			}
		}
		ok(resyncs > 0, "the test never reordered updates in a way that needed a resync");
	});

	test("any corrupted update it accepts applies cleanly", () => {
		let accepted = 0;
		for (const seed of SEEDS) {
			const rng = random(seed);
			const { server, peers, send, edit, settle } = session(rng, 2);
			const samples: Uint8Array[] = [];
			for (let step = 0; step < 60; step++) {
				const peer = peers[rng.int(peers.length)]!;
				edit(peer);
				for (const update of peer.outbox.splice(0)) {
					samples.push(update);
					send(peer, update);
				}
			}
			settle();
			samples.push(Y.encodeStateAsUpdate(peers[0]!.document));
			for (let round = 0; round < 50; round++) {
				const corrupted = Uint8Array.from(samples[rng.int(samples.length)]!);
				for (let flips = 1 + rng.int(3); flips > 0; flips--) {
					corrupted[rng.int(corrupted.length)] = rng.int(256);
				}
				const target = new Y.Doc();
				Y.applyUpdate(target, Y.encodeStateAsUpdate(server));
				let summary: UpdateSummary;
				try {
					summary = inspectUpdate(target, corrupted);
				} catch {
					// Refused, or the decoder threw: either way the server never applies it.
					continue;
				}
				accepted++;
				try {
					applyInspected(target, corrupted, summary);
				} catch (error) {
					throw new Error(`seed ${seed}, round ${round}: ${String(error)}`, { cause: error });
				}
			}
		}
		ok(accepted > 0, "no corrupted update was accepted, so nothing was checked");
	});
});
