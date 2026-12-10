import { describe, test } from "node:test";
import { equal, ok, throws } from "node:assert/strict";
import * as encoding from "lib0/encoding";
import * as Y from "yjs";
import {
	DOCUMENT_CONTENT_KEY,
	REJECTED_UPDATE_REASON_PREFIX,
} from "../../../shared/collaboration.ts";
import { MAX_EDITABLE_FILE_BYTES } from "../projects/content-limits.ts";
import {
	dropPendingUpdates,
	inspectUpdate,
	MAX_DOCUMENT_STRUCTS,
	readMessageUpdate,
	RejectedUpdateError,
	releaseUpdate,
	reserveUpdate,
} from "./update-limits.ts";

function captureUpdates(edit: (document: Y.Doc) => void): Uint8Array[] {
	const document = new Y.Doc();
	const updates: Uint8Array[] = [];
	document.on("update", (update: Uint8Array) => updates.push(update));
	edit(document);
	return updates;
}

const STRING_CONTENT = 4;
const HAS_ORIGIN = 0x80;

type RawItem = { origin?: [client: number, clock: number]; text: string };

/** Encodes a V1 update with string items, root-level unless they name an origin. */
function rawUpdate(
	clients: Array<{ client: number; clock: number; items: RawItem[] }>,
): Uint8Array {
	const encoder = encoding.createEncoder();
	encoding.writeVarUint(encoder, clients.length);
	for (const { client, clock, items } of clients) {
		encoding.writeVarUint(encoder, items.length);
		encoding.writeVarUint(encoder, client);
		encoding.writeVarUint(encoder, clock);
		for (const { origin, text } of items) {
			if (origin) {
				encoding.writeUint8(encoder, HAS_ORIGIN | STRING_CONTENT);
				encoding.writeVarUint(encoder, origin[0]);
				encoding.writeVarUint(encoder, origin[1]);
			} else {
				encoding.writeUint8(encoder, STRING_CONTENT);
				encoding.writeVarUint(encoder, 1);
				encoding.writeVarString(encoder, DOCUMENT_CONTENT_KEY);
			}
			encoding.writeVarString(encoder, text);
		}
	}
	encoding.writeVarUint(encoder, 0);
	return encoding.toUint8Array(encoder);
}

const isResync = (error: unknown) =>
	error instanceof RejectedUpdateError && !error.reason.startsWith(REJECTED_UPDATE_REASON_PREFIX);

function message(type: number, step: number | undefined, payload?: Uint8Array): Uint8Array {
	const encoder = encoding.createEncoder();
	encoding.writeVarString(encoder, "project/p/deck.md");
	encoding.writeVarUint(encoder, type);
	if (step !== undefined) {
		encoding.writeVarUint(encoder, step);
	}
	if (payload) {
		encoding.writeVarUint8Array(encoder, payload);
	}
	return encoding.toUint8Array(encoder);
}

/** Encodes a V1 update that only deletes the given clock ranges, as written. */
function rawDeleteUpdate(
	clients: Array<{ client: number; ranges: Array<[clock: number, length: number]> }>,
): Uint8Array {
	const encoder = encoding.createEncoder();
	encoding.writeVarUint(encoder, 0);
	encoding.writeVarUint(encoder, clients.length);
	for (const { client, ranges } of clients) {
		encoding.writeVarUint(encoder, client);
		encoding.writeVarUint(encoder, ranges.length);
		for (const [clock, length] of ranges) {
			encoding.writeVarUint(encoder, clock);
			encoding.writeVarUint(encoder, length);
		}
	}
	return encoding.toUint8Array(encoder);
}

describe("collaborative update limits", () => {
	test("reads updates only from sync step 2 and update messages", () => {
		const update = new Uint8Array([1, 2, 3]);
		equal(readMessageUpdate(message(0, 2, update))?.length, 3);
		equal(readMessageUpdate(message(4, 1, update))?.length, 3);
		equal(readMessageUpdate(message(0, 0, update)), undefined);
		equal(readMessageUpdate(message(1, undefined, update)), undefined);
	});

	test("accepts ordinary text edits applied in order", () => {
		const source = new Y.Doc();
		const updates: Uint8Array[] = [];
		source.on("update", (update: Uint8Array) => updates.push(update));
		const text = source.getText(DOCUMENT_CONTENT_KEY);
		text.insert(0, "hello world 👋");
		text.insert(5, ",");
		text.delete(0, 3);
		for (let index = 0; index < 200; index++) {
			text.insert((index * 7) % text.length, "ab");
			text.delete((index * 13) % (text.length - 1), 1);
		}

		const target = new Y.Doc();
		updates.forEach((update, index) => {
			const summary = inspectUpdate(target, update);
			if (index === 0) {
				equal(summary.insertedCharacters, "hello world 👋".length);
			}
			reserveUpdate(target, update, summary);
			Y.applyUpdate(target, update);
			releaseUpdate(update);
		});
		equal(target.getText(DOCUMENT_CONTENT_KEY).toJSON(), text.toJSON());
		equal(target.store.pendingStructs, null);

		// A reconnecting client sends only missing structs, but its whole delete set.
		const resync = Y.encodeStateAsUpdate(source, Y.encodeStateVector(target));
		equal(inspectUpdate(target, resync).structs, 0);
	});

	test("rejects other root types, embeds and formatting", () => {
		const hostile = [
			captureUpdates((document) => document.getMap("junk").set("x", "y".repeat(1000))),
			captureUpdates((document) => document.getText("other").insert(0, "x")),
			captureUpdates((document) => document.getText(DOCUMENT_CONTENT_KEY).insertEmbed(0, {})),
			captureUpdates((document) =>
				document.getText(DOCUMENT_CONTENT_KEY).insert(0, "x", { bold: true }),
			),
		];
		for (const updates of hostile) {
			throws(() => inspectUpdate(new Y.Doc(), Y.mergeUpdates(updates)), RejectedUpdateError);
		}
	});

	test("rejects updates Yjs would have to queue", () => {
		const updates = captureUpdates((document) => {
			const text = document.getText(DOCUMENT_CONTENT_KEY);
			text.insert(0, "abc");
			text.insert(1, "x");
			text.delete(0, 1);
		});
		const target = new Y.Doc();
		// The insert and the delete both depend on the first update. The client resyncs, keeping its edits.
		throws(() => inspectUpdate(target, updates[1]!), isResync);
		throws(() => inspectUpdate(target, updates[2]!), isResync);
		Y.applyUpdate(target, updates[0]!);
		inspectUpdate(target, updates[1]!);
		inspectUpdate(target, updates[2]!);
	});

	test("rejects items that can never be integrated", () => {
		const document = new Y.Doc();
		document.getText(DOCUMENT_CONTENT_KEY).insert(0, "hello");
		const cycle = rawUpdate([
			{ client: 111, clock: 0, items: [{ origin: [222, 0], text: "a" }] },
			{ client: 222, clock: 0, items: [{ origin: [111, 0], text: "b" }] },
		]);
		// An item placed next to one later in its own client.
		const forward = rawUpdate([
			{
				client: 333,
				clock: 0,
				items: [{ origin: [333, 1], text: "a" }, { text: "b" }],
			},
		]);
		const selfReference = rawUpdate([
			{ client: 444, clock: 0, items: [{ origin: [444, 0], text: "a" }] },
		]);
		for (const update of [cycle, forward, selfReference]) {
			throws(() => inspectUpdate(document, update), isResync);
		}

		// Yjs would queue these for good; the safety net drops them.
		Y.applyUpdate(document, cycle);
		ok(document.store.pendingStructs);
		equal(dropPendingUpdates(document), true);
		equal(document.store.pendingStructs, null);
		equal(dropPendingUpdates(document), false);
		equal(document.getText(DOCUMENT_CONTENT_KEY).toJSON(), "hello");
	});

	test("accepts items that depend on items later in the same update", () => {
		const document = new Y.Doc();
		document.getText(DOCUMENT_CONTENT_KEY).insert(0, "hello");
		const clientId = document.clientID;
		// Yjs integrates client 999 first; its item needs client 5 integrated before it, in order.
		const update = rawUpdate([
			{ client: 999, clock: 0, items: [{ origin: [5, 1], text: "c" }] },
			{
				client: 5,
				clock: 0,
				items: [
					{ origin: [clientId, 4], text: "a" },
					{ origin: [5, 0], text: "b" },
				],
			},
		]);
		equal(inspectUpdate(document, update).insertedCharacters, 3);
		Y.applyUpdate(document, update);
		equal(document.store.pendingStructs, null);
		equal(document.getText(DOCUMENT_CONTENT_KEY).toJSON(), "helloabc");
	});

	test("accepts concurrent edits from several clients merged into one update", () => {
		const base = new Y.Doc();
		base.getText(DOCUMENT_CONTENT_KEY).insert(0, "hello world");
		const peers = [new Y.Doc(), new Y.Doc(), new Y.Doc()];
		const updates: Uint8Array[] = [];
		for (const [index, peer] of peers.entries()) {
			Y.applyUpdate(peer, Y.encodeStateAsUpdate(base));
			peer.on("update", (update: Uint8Array) => updates.push(update));
			const text = peer.getText(DOCUMENT_CONTENT_KEY);
			text.insert(index * 3, `[${index}]`);
			text.delete(text.length - 2, 1);
			// Each peer builds on the edits of the ones before it.
			if (index + 1 < peers.length) {
				Y.applyUpdate(peers[index + 1]!, Y.encodeStateAsUpdate(peer));
			}
		}
		const target = new Y.Doc();
		Y.applyUpdate(target, Y.encodeStateAsUpdate(base));
		const merged = Y.mergeUpdates(updates);
		inspectUpdate(target, merged);
		Y.applyUpdate(target, merged);
		equal(target.store.pendingStructs, null);
		equal(
			target.getText(DOCUMENT_CONTENT_KEY).toJSON(),
			peers.at(-1)!.getText(DOCUMENT_CONTENT_KEY).toJSON(),
		);
	});

	test("rejects updates that would take the text past the cap", () => {
		const document = new Y.Doc();
		document.getText(DOCUMENT_CONTENT_KEY).insert(0, "x".repeat(MAX_EDITABLE_FILE_BYTES - 10));
		const message = () => new Uint8Array(1);
		const small = { structs: 2, insertedCharacters: 100, onlyDeletes: false };
		reserveUpdate(document, message(), small);
		throws(
			() => reserveUpdate(document, message(), { ...small, insertedCharacters: 100_000 }),
			RejectedUpdateError,
		);
		throws(
			() =>
				reserveUpdate(document, message(), {
					...small,
					insertedCharacters: MAX_EDITABLE_FILE_BYTES + 100,
				}),
			RejectedUpdateError,
		);
	});

	test("marks refusals so the client drops the refused edit", () => {
		ok(
			new RejectedUpdateError("Document is too large").reason.startsWith(
				REJECTED_UPDATE_REASON_PREFIX,
			),
		);
	});

	test("lets deletions through when the document is over a limit", () => {
		const document = new Y.Doc();
		document.getText(DOCUMENT_CONTENT_KEY).insert(0, "x".repeat(2 * MAX_EDITABLE_FILE_BYTES + 1));
		// Deleting text from a document over the text cap.
		reserveUpdate(document, new Uint8Array(1), {
			structs: 2,
			insertedCharacters: 0,
			onlyDeletes: true,
		});
		throws(
			() =>
				reserveUpdate(document, new Uint8Array(1), {
					structs: 2,
					insertedCharacters: 1,
					onlyDeletes: false,
				}),
			RejectedUpdateError,
		);

		const full = new Y.Doc();
		reserveUpdate(full, new Uint8Array(1), {
			structs: MAX_DOCUMENT_STRUCTS,
			insertedCharacters: 0,
			onlyDeletes: false,
		});
		// The client's half of the handshake, or a delete that splits nothing.
		reserveUpdate(full, new Uint8Array(1), {
			structs: 0,
			insertedCharacters: 0,
			onlyDeletes: true,
		});
		throws(
			() =>
				reserveUpdate(full, new Uint8Array(1), {
					structs: 1,
					insertedCharacters: 0,
					onlyDeletes: false,
				}),
			RejectedUpdateError,
		);
		// A delete that splits items, up to twice the cap.
		reserveUpdate(full, new Uint8Array(1), {
			structs: 2,
			insertedCharacters: 0,
			onlyDeletes: true,
		});
		throws(
			() =>
				reserveUpdate(full, new Uint8Array(1), {
					structs: MAX_DOCUMENT_STRUCTS,
					insertedCharacters: 0,
					onlyDeletes: true,
				}),
			RejectedUpdateError,
		);
	});

	test("summarizes deletions that split items as deletions", () => {
		const source = new Y.Doc();
		const text = source.getText(DOCUMENT_CONTENT_KEY);
		text.insert(0, "hello world");
		const target = new Y.Doc();
		Y.applyUpdate(target, Y.encodeStateAsUpdate(source));
		const updates: Uint8Array[] = [];
		source.on("update", (update: Uint8Array) => updates.push(update));
		text.delete(3, 4);
		const summary = inspectUpdate(target, updates[0]!);
		equal(summary.onlyDeletes, true);
		equal(summary.insertedCharacters, 0);
		ok(summary.structs > 0);
		text.insert(0, "x");
		equal(inspectUpdate(target, Y.mergeUpdates(updates)).onlyDeletes, false);
	});

	test("counts growth reserved by updates not applied yet", () => {
		const document = new Y.Doc();
		const first = new Uint8Array(1);
		const half = {
			structs: MAX_DOCUMENT_STRUCTS / 2 + 1,
			insertedCharacters: 1,
			onlyDeletes: false,
		};
		reserveUpdate(document, first, half);
		throws(() => reserveUpdate(document, new Uint8Array(1), half), RejectedUpdateError);
		releaseUpdate(first);
		reserveUpdate(document, new Uint8Array(1), half);
	});
});

test("refuses delete ranges Yjs never writes", () => {
	const document = new Y.Doc();
	const text = document.getText(DOCUMENT_CONTENT_KEY);
	for (let index = 0; index < 10; index++) {
		text.insert(index, String(index));
	}
	const client = document.clientID;

	// Several sorted, separate ranges, as Yjs writes them, pass.
	const peer = new Y.Doc();
	Y.applyUpdate(peer, Y.encodeStateAsUpdate(document));
	const deletes: Uint8Array[] = [];
	peer.on("update", (update: Uint8Array) => deletes.push(update));
	peer.transact(() => {
		peer.getText(DOCUMENT_CONTENT_KEY).delete(7, 2);
		peer.getText(DOCUMENT_CONTENT_KEY).delete(1, 2);
	});
	equal(inspectUpdate(document, deletes[0]!).onlyDeletes, true);
	inspectUpdate(
		document,
		rawDeleteUpdate([
			{
				client,
				ranges: [
					[1, 2],
					[5, 1],
				],
			},
		]),
	);

	const malformed = [
		rawDeleteUpdate([
			{
				client,
				ranges: [
					[0, 5],
					[2, 5],
				],
			},
		]),
		rawDeleteUpdate([
			{
				client,
				ranges: [
					[5, 1],
					[1, 2],
				],
			},
		]),
		rawDeleteUpdate([{ client, ranges: [[3, 0]] }]),
		rawDeleteUpdate([{ client, ranges: [[10, 0]] }]),
		rawDeleteUpdate([
			{ client, ranges: [[0, 5]] },
			{ client, ranges: [[0, 5]] },
		]),
	];
	for (const update of malformed) {
		throws(() => inspectUpdate(document, update), /Malformed update/);
	}
	peer.destroy();
	document.destroy();
});
