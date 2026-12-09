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
		const resync = (error: unknown) =>
			error instanceof RejectedUpdateError &&
			!error.reason.startsWith(REJECTED_UPDATE_REASON_PREFIX);
		throws(() => inspectUpdate(target, updates[1]!), resync);
		throws(() => inspectUpdate(target, updates[2]!), resync);
		Y.applyUpdate(target, updates[0]!);
		inspectUpdate(target, updates[1]!);
		inspectUpdate(target, updates[2]!);
	});

	test("rejects updates that would take the text past the cap", () => {
		const document = new Y.Doc();
		document.getText(DOCUMENT_CONTENT_KEY).insert(0, "x".repeat(MAX_EDITABLE_FILE_BYTES - 10));
		const message = () => new Uint8Array(1);
		const small = { structs: 2, insertedCharacters: 100 };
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

	test("lets updates that add nothing through when the document is over a limit", () => {
		const document = new Y.Doc();
		document.getText(DOCUMENT_CONTENT_KEY).insert(0, "x".repeat(2 * MAX_EDITABLE_FILE_BYTES + 1));
		// Deleting text from a document over the text cap.
		reserveUpdate(document, new Uint8Array(1), { structs: 2, insertedCharacters: 0 });
		throws(
			() => reserveUpdate(document, new Uint8Array(1), { structs: 2, insertedCharacters: 1 }),
			RejectedUpdateError,
		);
		const full = new Y.Doc();
		reserveUpdate(full, new Uint8Array(1), {
			structs: MAX_DOCUMENT_STRUCTS,
			insertedCharacters: 0,
		});
		// The client's half of the handshake, or a delete that splits nothing.
		reserveUpdate(full, new Uint8Array(1), { structs: 0, insertedCharacters: 0 });
		throws(
			() => reserveUpdate(full, new Uint8Array(1), { structs: 1, insertedCharacters: 0 }),
			RejectedUpdateError,
		);
	});

	test("counts growth reserved by updates not applied yet", () => {
		const document = new Y.Doc();
		const first = new Uint8Array(1);
		const half = { structs: MAX_DOCUMENT_STRUCTS / 2 + 1, insertedCharacters: 1 };
		reserveUpdate(document, first, half);
		throws(() => reserveUpdate(document, new Uint8Array(1), half), RejectedUpdateError);
		releaseUpdate(first);
		reserveUpdate(document, new Uint8Array(1), half);
	});
});
