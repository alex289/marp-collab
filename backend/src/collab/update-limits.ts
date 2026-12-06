import * as decoding from "lib0/decoding";
import * as Y from "yjs";
import { DOCUMENT_CONTENT_KEY } from "../../../shared/collaboration.ts";
import { MAX_EDITABLE_FILE_BYTES } from "../projects/content-limits.ts";

// Hocuspocus message types and y-protocols sync steps that carry a Yjs update.
const MESSAGE_SYNC = 0;
const MESSAGE_SYNC_REPLY = 4;
const SYNC_STEP_2 = 1;
const SYNC_UPDATE = 2;

// Yjs V1 struct encoding: the low five bits of `info` pick the struct or content kind.
const KIND_BITS = 0b11111;
const KIND_GC = 0;
const KIND_SKIP = 10;
const CONTENT_DELETED = 1;
const CONTENT_STRING = 4;
const HAS_PARENT_SUB = 0b0010_0000;
const HAS_RIGHT_ORIGIN = 0b0100_0000;
const HAS_ORIGIN = 0b1000_0000;

/** Past the editable file cap, only edits inserting this much or less are accepted (like deleting). */
const SMALL_INSERT_CHARACTERS = 64 * 1024;
/** Items stay in memory (and in the saved state) even when deleted; each costs ~100+ bytes. */
export const MAX_DOCUMENT_STRUCTS = 500_000;
/** Updates whose dependencies never arrive wait in memory and are saved with the document. */
const MAX_PENDING_BYTES = 1024 * 1024;

export type UpdateSummary = {
	structs: number;
	deleteRanges: number;
	insertedCharacters: number;
};

export class RejectedUpdateError extends Error {
	/** Hocuspocus forwards only `reason` to the client. */
	readonly reason: string;

	constructor(reason: string) {
		super(reason);
		this.reason = reason;
	}
}

/** The Yjs update in a Hocuspocus message, or undefined for handshakes, presence and the rest. */
export function readMessageUpdate(message: Uint8Array): Uint8Array | undefined {
	const decoder = decoding.createDecoder(message);
	decoding.readVarString(decoder);
	const type = decoding.readVarUint(decoder);
	if (type !== MESSAGE_SYNC && type !== MESSAGE_SYNC_REPLY) {
		return undefined;
	}
	const step = decoding.readVarUint(decoder);
	return step === SYNC_STEP_2 || step === SYNC_UPDATE
		? decoding.readVarUint8Array(decoder)
		: undefined;
}

/**
 * Walks a V1 update without integrating it. Documents only hold the `content` text, which the
 * editor fills with plain strings, so anything else (other root types, nested types, embeds,
 * formatting, JSON or binary content) is rejected: none of it counts toward the text length, so
 * it would let a client grow server memory and the saved state without limit.
 */
export function summarizeUpdate(update: Uint8Array): UpdateSummary {
	const decoder = new Y.UpdateDecoderV1(decoding.createDecoder(update));
	const summary: UpdateSummary = { structs: 0, deleteRanges: 0, insertedCharacters: 0 };

	const clients = decoding.readVarUint(decoder.restDecoder);
	for (let client = 0; client < clients; client++) {
		const structs = decoding.readVarUint(decoder.restDecoder);
		decoder.readClient();
		decoding.readVarUint(decoder.restDecoder);
		summary.structs += structs;
		for (let index = 0; index < structs; index++) {
			const info = decoder.readInfo();
			const kind = info & KIND_BITS;
			if (kind === KIND_GC) {
				decoder.readLen();
				continue;
			}
			if (kind === KIND_SKIP) {
				decoding.readVarUint(decoder.restDecoder);
				continue;
			}
			if (info & HAS_ORIGIN) {
				decoder.readLeftID();
			}
			if (info & HAS_RIGHT_ORIGIN) {
				decoder.readRightID();
			}
			if ((info & (HAS_ORIGIN | HAS_RIGHT_ORIGIN)) === 0) {
				// Without origins, the item names its parent: a root type by name, or a nested type.
				if (!decoder.readParentInfo() || decoder.readString() !== DOCUMENT_CONTENT_KEY) {
					throw new RejectedUpdateError("Unsupported document content");
				}
				if (info & HAS_PARENT_SUB) {
					throw new RejectedUpdateError("Unsupported document content");
				}
			}
			if (kind === CONTENT_STRING) {
				summary.insertedCharacters += decoder.readString().length;
			} else if (kind === CONTENT_DELETED) {
				decoder.readLen();
			} else {
				throw new RejectedUpdateError("Unsupported document content");
			}
		}
	}

	const deleteClients = decoding.readVarUint(decoder.restDecoder);
	for (let client = 0; client < deleteClients; client++) {
		decoder.resetDsCurVal();
		decoding.readVarUint(decoder.restDecoder);
		const ranges = decoding.readVarUint(decoder.restDecoder);
		summary.deleteRanges += ranges;
		for (let index = 0; index < ranges; index++) {
			decoder.readDsClock();
			decoder.readDsLen();
		}
	}
	return summary;
}

function countStructs(document: Y.Doc): number {
	let count = 0;
	for (const structs of document.store.clients.values()) {
		count += structs.length;
	}
	return count;
}

function pendingBytes(document: Y.Doc): number {
	return (
		(document.store.pendingStructs?.update.byteLength ?? 0) +
		(document.store.pendingDs?.byteLength ?? 0)
	);
}

/**
 * Throws if applying an update would grow the document past its limits. The WebSocket frame
 * limit bounds a single message, not how far a document grows, so this is checked before each
 * update is applied. Editable files are capped at MAX_EDITABLE_FILE_BYTES; past that, only small
 * inserts are accepted, and nothing past twice the cap.
 */
export function assertUpdateWithinLimits(document: Y.Doc, summary: UpdateSummary): void {
	const length = document.getText(DOCUMENT_CONTENT_KEY).length + summary.insertedCharacters;
	if (
		length > 2 * MAX_EDITABLE_FILE_BYTES ||
		(length > MAX_EDITABLE_FILE_BYTES && summary.insertedCharacters > SMALL_INSERT_CHARACTERS)
	) {
		throw new RejectedUpdateError("Document is too large");
	}
	// Integrating an item or applying a delete range splits at most two existing items.
	const structs = countStructs(document) + 2 * (summary.structs + summary.deleteRanges);
	if (structs > MAX_DOCUMENT_STRUCTS || pendingBytes(document) > MAX_PENDING_BYTES) {
		throw new RejectedUpdateError("Document has too much edit history");
	}
}
