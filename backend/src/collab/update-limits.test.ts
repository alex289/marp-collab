import { describe, test } from "node:test";
import { equal, throws } from "node:assert/strict";
import * as encoding from "lib0/encoding";
import * as Y from "yjs";
import { DOCUMENT_CONTENT_KEY } from "../../../shared/collaboration.ts";
import { MAX_EDITABLE_FILE_BYTES } from "../projects/content-limits.ts";
import {
	assertUpdateWithinLimits,
	readMessageUpdate,
	RejectedUpdateError,
	summarizeUpdate,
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

	test("accepts ordinary text edits and counts inserted characters", () => {
		const updates = captureUpdates((document) => {
			const text = document.getText(DOCUMENT_CONTENT_KEY);
			text.insert(0, "hello world");
			text.insert(5, ",");
			text.delete(0, 3);
		});
		const summaries = updates.map(summarizeUpdate);
		equal(summaries[0]!.insertedCharacters, 11);
		equal(summaries[1]!.insertedCharacters, 1);
		equal(summaries[2]!.deleteRanges, 1);

		const merged = summarizeUpdate(Y.mergeUpdates(updates));
		assertUpdateWithinLimits(new Y.Doc(), merged);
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
			throws(() => summarizeUpdate(Y.mergeUpdates(updates)), RejectedUpdateError);
		}
	});

	test("rejects updates that would take the text past the cap", () => {
		const document = new Y.Doc();
		document.getText(DOCUMENT_CONTENT_KEY).insert(0, "x".repeat(MAX_EDITABLE_FILE_BYTES - 10));
		const small = { structs: 1, deleteRanges: 0, insertedCharacters: 100 };
		assertUpdateWithinLimits(document, small);
		throws(
			() => assertUpdateWithinLimits(document, { ...small, insertedCharacters: 100_000 }),
			RejectedUpdateError,
		);
		throws(
			() =>
				assertUpdateWithinLimits(document, {
					...small,
					insertedCharacters: MAX_EDITABLE_FILE_BYTES + 100,
				}),
			RejectedUpdateError,
		);
	});

	test("rejects updates that would add too many items", () => {
		throws(
			() =>
				assertUpdateWithinLimits(new Y.Doc(), {
					structs: 300_000,
					deleteRanges: 0,
					insertedCharacters: 1,
				}),
			RejectedUpdateError,
		);
	});
});
