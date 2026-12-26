import { TOO_MANY_OPEN_DOCUMENTS_REASON } from "../../../shared/collaboration.ts";

/**
 * Bounds the memory one user can claim over all connections. An editor tab opens two documents:
 * its file and the project's presence document.
 */
export const MAX_OPEN_DOCUMENTS_PER_USER = 20;
/** An open that authenticated but never connected (its document failed to load) stops counting. */
const PENDING_OPEN_MS = 60_000;

type OpenDocument = {
	name: string;
	getConnections(): Iterable<{ context: { userId?: string } | undefined }>;
};

/** Opens that authenticated but have not connected yet, as user, document name and start times. */
const pendingOpens = new Map<string, Map<string, number[]>>();

export class TooManyOpenDocumentsError extends Error {
	/** Hocuspocus forwards only `reason` to the client. */
	readonly reason = TOO_MANY_OPEN_DOCUMENTS_REASON;

	constructor() {
		super(TOO_MANY_OPEN_DOCUMENTS_REASON);
	}
}

function pruneExpiredPendingOpens(now: number): void {
	for (const [ownerId, pending] of pendingOpens) {
		for (const [name, startedAt] of pending) {
			const current = startedAt.filter((time) => now - time < PENDING_OPEN_MS);
			if (current.length > 0) {
				pending.set(name, current);
			} else {
				pending.delete(name);
			}
		}
		if (pending.size === 0) {
			pendingOpens.delete(ownerId);
		}
	}
}

/**
 * Throws past MAX_OPEN_DOCUMENTS_PER_USER; otherwise counts this open until `finishDocumentOpen`.
 * Call it synchronously as the last step of authentication, so concurrent opens can't all pass.
 */
export function reserveDocumentOpen(
	documents: Iterable<OpenDocument>,
	userId: string,
	documentName: string,
	now = Date.now(),
): void {
	if (pendingOpens.size > 64) {
		pruneExpiredPendingOpens(now);
	}
	const pending = pendingOpens.get(userId) ?? new Map<string, number[]>();
	const open = new Set<string>();
	for (const [name, startedAt] of pending) {
		const current = startedAt.filter((time) => now - time < PENDING_OPEN_MS);
		if (current.length > 0) {
			pending.set(name, current);
			open.add(name);
		} else {
			pending.delete(name);
		}
	}
	for (const document of documents) {
		for (const connection of document.getConnections()) {
			if (connection.context?.userId === userId) {
				open.add(document.name);
				break;
			}
		}
	}
	if (!open.has(documentName) && open.size >= MAX_OPEN_DOCUMENTS_PER_USER) {
		if (pending.size === 0) {
			pendingOpens.delete(userId);
		}
		throw new TooManyOpenDocumentsError();
	}
	pending.set(documentName, [...(pending.get(documentName) ?? []), now]);
	pendingOpens.set(userId, pending);
}

/** The open connected; from now on, its connection counts instead. */
export function finishDocumentOpen(userId: string, documentName: string): void {
	const pending = pendingOpens.get(userId);
	const startedAt = pending?.get(documentName);
	if (!pending || !startedAt) {
		return;
	}
	startedAt.shift();
	if (startedAt.length === 0) {
		pending.delete(documentName);
	}
	if (pending.size === 0) {
		pendingOpens.delete(userId);
	}
}
