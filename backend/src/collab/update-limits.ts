import * as decoding from "lib0/decoding";
import * as Y from "yjs";
import {
	DOCUMENT_CONTENT_KEY,
	REJECTED_UPDATE_REASON_PREFIX,
} from "../../../shared/collaboration.ts";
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
	/** Upper bound on the items this update adds to the document, including splits. */
	structs: number;
	insertedCharacters: number;
};

export class RejectedUpdateError extends Error {
	/** Hocuspocus forwards only `reason` to the client. */
	readonly reason: string;

	/**
	 * With `resync`, the client keeps its edits and reconnects, and the handshake sends everything
	 * the server lacks. Otherwise the client recognizes the prefix, drops its edits and reloads.
	 */
	constructor(reason: string, { resync = false }: { resync?: boolean } = {}) {
		super(reason);
		this.reason = resync ? reason : REJECTED_UPDATE_REASON_PREFIX + reason;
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

type StructList = Array<Y.Item | Y.GC>;

/** Splits applying the delete range [clock, clockEnd) causes; Yjs splits only live items. */
function countDeleteSplits(
	structs: StructList | undefined,
	state: number,
	clock: number,
	clockEnd: number,
): number {
	if (!structs || clock >= state) {
		// The range targets items in this same update.
		return 2;
	}
	let splits = clockEnd > state ? 1 : 0;
	const first = structs[Y.findIndexSS(structs, clock)]!;
	if (!first.deleted && first.id.clock < clock) {
		splits++;
	}
	const last = structs[Y.findIndexSS(structs, Math.min(clockEnd, state) - 1)]!;
	if (!last.deleted && last.id.clock + last.length > clockEnd) {
		splits++;
	}
	return splits;
}

/**
 * An honest client gets here after the server lost some of its updates (a restart before saving,
 * a connection that died with messages in flight) and it sends an edit before the handshake.
 */
function missingChanges(): RejectedUpdateError {
	return new RejectedUpdateError("Update depends on missing changes", { resync: true });
}

/**
 * Walks a V1 update against the document without integrating it, and throws if it holds anything
 * a well-behaved editor never sends:
 * - Content other than plain strings in the `content` text (other root types, nested types,
 *   embeds, formatting, JSON or binary content). None of it counts toward the text length.
 * - Structs or deletes Yjs could not apply yet because something they depend on is missing.
 *   Yjs queues those, compressed and uncounted, and a later update can release them all at once.
 *   The client is asked to resync instead.
 */
export function inspectUpdate(document: Y.Doc, update: Uint8Array): UpdateSummary {
	const { store } = document;
	const decoder = new Y.UpdateDecoderV1(decoding.createDecoder(update));
	const summary: UpdateSummary = { structs: 0, insertedCharacters: 0 };
	/** End clock of what the store and this update hold, per client in the update. */
	const knownEnd = new Map<number, number>();
	const endOf = (client: number) => knownEnd.get(client) ?? Y.getState(store, client);
	/** Client and clock pairs of the items new items are placed next to. */
	const origins: number[] = [];

	const clients = decoding.readVarUint(decoder.restDecoder);
	for (let clientIndex = 0; clientIndex < clients; clientIndex++) {
		const structs = decoding.readVarUint(decoder.restDecoder);
		const client = decoder.readClient();
		let clock = decoding.readVarUint(decoder.restDecoder);
		if (knownEnd.has(client)) {
			throw new RejectedUpdateError("Malformed update");
		}
		let end = Y.getState(store, client);
		// Integrating an item splits at most one existing item.
		summary.structs += 2 * structs;
		for (let index = 0; index < structs; index++) {
			const info = decoder.readInfo();
			const kind = info & KIND_BITS;
			if (kind === KIND_SKIP) {
				clock += decoding.readVarUint(decoder.restDecoder);
				continue;
			}
			let length: number;
			if (kind === KIND_GC) {
				length = decoder.readLen();
			} else {
				if (info & HAS_ORIGIN) {
					const origin = decoder.readLeftID();
					origins.push(origin.client, origin.clock);
				}
				if (info & HAS_RIGHT_ORIGIN) {
					const origin = decoder.readRightID();
					origins.push(origin.client, origin.clock);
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
					length = decoder.readString().length;
					summary.insertedCharacters += length;
				} else if (kind === CONTENT_DELETED) {
					length = decoder.readLen();
				} else {
					throw new RejectedUpdateError("Unsupported document content");
				}
			}
			if (clock > end) {
				throw missingChanges();
			}
			clock += length;
			end = Math.max(end, clock);
		}
		knownEnd.set(client, end);
	}
	for (let index = 0; index < origins.length; index += 2) {
		if (origins[index + 1]! >= endOf(origins[index]!)) {
			throw missingChanges();
		}
	}

	const deleteClients = decoding.readVarUint(decoder.restDecoder);
	for (let clientIndex = 0; clientIndex < deleteClients; clientIndex++) {
		decoder.resetDsCurVal();
		const client = decoding.readVarUint(decoder.restDecoder);
		const ranges = decoding.readVarUint(decoder.restDecoder);
		const structs = store.clients.get(client) as StructList | undefined;
		const state = Y.getState(store, client);
		for (let index = 0; index < ranges; index++) {
			const clock = decoder.readDsClock();
			const clockEnd = clock + decoder.readDsLen();
			if (clockEnd > endOf(client)) {
				throw missingChanges();
			}
			if (clockEnd > clock) {
				summary.structs += countDeleteSplits(structs, state, clock, clockEnd);
			}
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
 * Growth admitted by `reserveUpdate` but not applied yet. Updates from different connections are
 * checked while others wait to be applied; without this, each would pass against the same state.
 */
const reserved = new WeakMap<Y.Doc, UpdateSummary>();
const reservations = new WeakMap<Uint8Array, { document: Y.Doc; summary: UpdateSummary }>();

/**
 * Throws if applying an update would grow the document past its limits, and otherwise reserves
 * that growth until `releaseUpdate` is called with the same message after it was applied. The
 * WebSocket frame limit bounds a single message, not how far a document grows. Editable files are
 * capped at MAX_EDITABLE_FILE_BYTES; past that, only small inserts are accepted, and nothing past
 * twice the cap. Call it synchronously right before the update is applied.
 */
export function reserveUpdate(document: Y.Doc, message: Uint8Array, summary: UpdateSummary): void {
	const pending = reserved.get(document) ?? { structs: 0, insertedCharacters: 0 };
	// Updates that add nothing (the client's half of the handshake, already applied deletes) always
	// pass, so a document that is already over a limit still opens and can shrink.
	const length =
		document.getText(DOCUMENT_CONTENT_KEY).length +
		pending.insertedCharacters +
		summary.insertedCharacters;
	if (
		summary.insertedCharacters > 0 &&
		(length > 2 * MAX_EDITABLE_FILE_BYTES ||
			(length > MAX_EDITABLE_FILE_BYTES && summary.insertedCharacters > SMALL_INSERT_CHARACTERS))
	) {
		throw new RejectedUpdateError("Document is too large");
	}
	if (
		summary.structs > 0 &&
		(countStructs(document) + pending.structs + summary.structs > MAX_DOCUMENT_STRUCTS ||
			pendingBytes(document) > MAX_PENDING_BYTES)
	) {
		throw new RejectedUpdateError("Document has too much edit history");
	}
	reserved.set(document, {
		structs: pending.structs + summary.structs,
		insertedCharacters: pending.insertedCharacters + summary.insertedCharacters,
	});
	reservations.set(message, { document, summary });
}

export function releaseUpdate(message: Uint8Array): void {
	const reservation = reservations.get(message);
	if (!reservation) {
		return;
	}
	reservations.delete(message);
	const pending = reserved.get(reservation.document);
	if (pending) {
		reserved.set(reservation.document, {
			structs: pending.structs - reservation.summary.structs,
			insertedCharacters: pending.insertedCharacters - reservation.summary.insertedCharacters,
		});
	}
}
