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

/** Past the editable file cap, only inserts up to this size are accepted. */
const SMALL_INSERT_CHARACTERS = 64 * 1024;
/**
 * Deleted items stay in memory and in the saved state. Past this, only deletions are accepted,
 * and nothing past twice this.
 */
export const MAX_DOCUMENT_STRUCTS = 500_000;

type Growth = {
	/** Upper bound on the items this update adds to the document, including splits. */
	structs: number;
	insertedCharacters: number;
};

export type UpdateSummary = Growth & {
	/** Any `structs` come only from splitting existing items. */
	onlyDeletes: boolean;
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

/** An honest client hits this when the server lost some of its updates, so it resyncs. */
export function missingChanges(): RejectedUpdateError {
	return new RejectedUpdateError("Update depends on missing changes", { resync: true });
}

function tooMuchHistory(): RejectedUpdateError {
	return new RejectedUpdateError("Document has too much edit history");
}

/** `dependencies` holds flat client, clock pairs of the items it is placed next to. */
type UpdateStruct = { clock: number; end: number; dependencies: number[] };

/**
 * Integrates the structs in an order Yjs could, without touching the document, and returns each
 * client's end clock. Throws if a struct could never be integrated.
 */
function simulateIntegration(
	store: Y.Doc["store"],
	structsByClient: Map<number, UpdateStruct[]>,
): Map<number, number> {
	const ends = new Map<number, number>();
	const endOf = (client: number) => ends.get(client) ?? Y.getState(store, client);
	const nextIndex = new Map<number, number>();
	for (const start of structsByClient.keys()) {
		// A client is on the stack at most once: needing one that already waits is a cycle.
		const stack: Array<{ client: number; target: number }> = [{ client: start, target: Infinity }];
		const waiting = new Set([start]);
		while (stack.length > 0) {
			const { client, target } = stack.at(-1)!;
			const structs = structsByClient.get(client)!;
			const index = nextIndex.get(client) ?? 0;
			if (endOf(client) > target || index === structs.length) {
				if (endOf(client) <= target && target !== Infinity) {
					throw missingChanges();
				}
				stack.pop();
				waiting.delete(client);
				continue;
			}
			const struct = structs[index]!;
			if (struct.clock > endOf(client)) {
				throw missingChanges();
			}
			const { dependencies } = struct;
			let blocked = -1;
			for (let dependency = 0; dependency < dependencies.length; dependency += 2) {
				if (dependencies[dependency + 1]! >= endOf(dependencies[dependency]!)) {
					blocked = dependency;
					break;
				}
			}
			if (blocked === -1) {
				ends.set(client, Math.max(endOf(client), struct.end));
				nextIndex.set(client, index + 1);
				continue;
			}
			const dependencyClient = dependencies[blocked]!;
			if (waiting.has(dependencyClient) || !structsByClient.has(dependencyClient)) {
				throw missingChanges();
			}
			stack.push({ client: dependencyClient, target: dependencies[blocked + 1]! });
			waiting.add(dependencyClient);
		}
	}
	return ends;
}

/**
 * Summarizes a V1 update without applying it. Throws for anything but plain strings in the
 * `content` text, and asks the client to resync if Yjs would have to queue part of it.
 */
export function inspectUpdate(document: Y.Doc, update: Uint8Array): UpdateSummary {
	const { store } = document;
	const decoder = new Y.UpdateDecoderV1(decoding.createDecoder(update));
	const summary: UpdateSummary = { structs: 0, insertedCharacters: 0, onlyDeletes: true };
	const structsByClient = new Map<number, UpdateStruct[]>();

	const clients = decoding.readVarUint(decoder.restDecoder);
	for (let clientIndex = 0; clientIndex < clients; clientIndex++) {
		const structCount = decoding.readVarUint(decoder.restDecoder);
		const client = decoder.readClient();
		let clock = decoding.readVarUint(decoder.restDecoder);
		if (structsByClient.has(client)) {
			throw new RejectedUpdateError("Malformed update");
		}
		const structs: UpdateStruct[] = [];
		structsByClient.set(client, structs);
		// Integrating an item splits at most one existing item.
		summary.structs += 2 * structCount;
		if (summary.structs > MAX_DOCUMENT_STRUCTS) {
			// No document could take it; stop before reading it all.
			throw tooMuchHistory();
		}
		for (let index = 0; index < structCount; index++) {
			const info = decoder.readInfo();
			const kind = info & KIND_BITS;
			if (kind === KIND_SKIP) {
				clock += decoding.readVarUint(decoder.restDecoder);
				continue;
			}
			summary.onlyDeletes = false;
			const dependencies: number[] = [];
			let length: number;
			if (kind === KIND_GC) {
				length = decoder.readLen();
			} else {
				if (info & HAS_ORIGIN) {
					const origin = decoder.readLeftID();
					dependencies.push(origin.client, origin.clock);
				}
				if (info & HAS_RIGHT_ORIGIN) {
					const origin = decoder.readRightID();
					dependencies.push(origin.client, origin.clock);
				}
				if ((info & (HAS_ORIGIN | HAS_RIGHT_ORIGIN)) === 0) {
					// Without origins, the item names its parent. Only the `content` root is accepted, so
					// no item depends on a parent item.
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
			structs.push({ clock, end: clock + length, dependencies });
			clock += length;
		}
	}
	const ends = simulateIntegration(store, structsByClient);

	// Yjs writes each client's delete ranges once, sorted, merged and non-empty; refuse anything else.
	const deleteClients = decoding.readVarUint(decoder.restDecoder);
	const deleteClientsSeen = new Set<number>();
	for (let clientIndex = 0; clientIndex < deleteClients; clientIndex++) {
		decoder.resetDsCurVal();
		const client = decoding.readVarUint(decoder.restDecoder);
		if (deleteClientsSeen.has(client)) {
			throw new RejectedUpdateError("Malformed update");
		}
		deleteClientsSeen.add(client);
		const ranges = decoding.readVarUint(decoder.restDecoder);
		const structs = store.clients.get(client) as StructList | undefined;
		const state = Y.getState(store, client);
		let previousEnd = 0;
		for (let index = 0; index < ranges; index++) {
			const clock = decoder.readDsClock();
			const clockEnd = clock + decoder.readDsLen();
			if (clockEnd <= clock || clock < previousEnd) {
				throw new RejectedUpdateError("Malformed update");
			}
			previousEnd = clockEnd;
			if (clockEnd > (ends.get(client) ?? state)) {
				throw missingChanges();
			}
			summary.structs += countDeleteSplits(structs, state, clock, clockEnd);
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

/**
 * Discards what Yjs queued for missing dependencies and returns whether there was any. A safety
 * net behind `inspectUpdate`: a queue that never drains would be saved and block all edits.
 */
export function dropPendingUpdates(document: Y.Doc): boolean {
	const { store } = document;
	if (!store.pendingStructs && !store.pendingDs) {
		return false;
	}
	store.pendingStructs = null;
	store.pendingDs = null;
	return true;
}

/**
 * Growth admitted but not applied yet, so updates checked while others wait to be applied don't
 * all pass against the same state.
 */
const reserved = new WeakMap<Y.Doc, Growth>();
const reservations = new WeakMap<Uint8Array, { document: Y.Doc; summary: Growth }>();

/**
 * Throws if the update would grow the document past its limits; otherwise reserves the growth until
 * `releaseUpdate(message)`. Call it synchronously right before the update is applied.
 */
export function reserveUpdate(document: Y.Doc, message: Uint8Array, summary: UpdateSummary): void {
	const pending = reserved.get(document) ?? { structs: 0, insertedCharacters: 0 };
	// Updates that add nothing (like the handshake) always pass, so a document over a limit still
	// opens. Deletions pass the text cap, so text can always be removed.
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
	// Deletions may pass the item cap, or a document at the cap could never change again.
	const maxStructs = summary.onlyDeletes ? 2 * MAX_DOCUMENT_STRUCTS : MAX_DOCUMENT_STRUCTS;
	if (
		summary.structs > 0 &&
		countStructs(document) + pending.structs + summary.structs > maxStructs
	) {
		throw tooMuchHistory();
	}
	reserved.set(document, {
		structs: pending.structs + summary.structs,
		insertedCharacters: pending.insertedCharacters + summary.insertedCharacters,
	});
	reservations.set(message, {
		document,
		summary: { structs: summary.structs, insertedCharacters: summary.insertedCharacters },
	});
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
