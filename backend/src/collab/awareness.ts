import type { beforeHandleAwarenessPayload } from "@hocuspocus/server";
import {
	clampPresentationView,
	MAX_PRESENTATION_CLOCK_SKEW_MS,
} from "../../../shared/presentation-sync.ts";

export type CollabContext = {
	userId: string;
	userName: string;
	userImage: string | null;
	/** Read-only collaborators follow presentations but cannot drive them. */
	readOnly: boolean;
};

/** One tab normally owns one Yjs client per document; allow a little slack for reconnects. */
const MAX_CLIENTS_PER_CONNECTION = 4;
/** Presence carries cursors and a few small fields; anything larger is abuse. */
const MAX_STATE_BYTES = 16 * 1024;
const COLOR_PATTERN = /^#[0-9a-f]{3,8}$/i;
const DEFAULT_COLOR = "#0ea5e9";

/** Disconnected clients each user keeps reserved per document; their oldest are forgotten first. */
const MAX_DETACHED_CLIENTS_PER_USER = 16;

/** `socketId` is null once the connection closed; the client stays reserved for its user. */
type ClientOwner = { socketId: string | null; userId: string };

/** Yjs client id → the user and connection that introduced it, per loaded document. */
const clientOwners = new Map<string, Map<number, ClientOwner>>();

function ownersFor(documentName: string): Map<number, ClientOwner> {
	let owners = clientOwners.get(documentName);
	if (!owners) {
		owners = new Map();
		clientOwners.set(documentName, owners);
	}
	return owners;
}

/**
 * Detaches the clients of a closed connection. A provider keeps its client id when it reconnects,
 * so the id stays bound to its user: only that user may claim it again.
 */
export function releaseAwarenessClients(documentName: string, socketId: string) {
	const owners = clientOwners.get(documentName);
	if (!owners) {
		return;
	}
	const users = new Set<string>();
	for (const [clientId, owner] of owners) {
		if (owner.socketId === socketId) {
			// Re-inserting keeps the map ordered by detach time. The loop visits the detached entry
			// again and skips it.
			owners.delete(clientId);
			owners.set(clientId, { socketId: null, userId: owner.userId });
			users.add(owner.userId);
		}
	}
	for (const userId of users) {
		const detached = [...owners].filter(
			([, owner]) => owner.socketId === null && owner.userId === userId,
		);
		for (const [clientId] of detached.slice(0, -MAX_DETACHED_CLIENTS_PER_USER)) {
			owners.delete(clientId);
		}
	}
}

/** Forgets every client of a document once it is unloaded, when no connections remain. */
export function forgetAwarenessClients(documentName: string) {
	clientOwners.delete(documentName);
}

function claimClient(
	owners: Map<number, ClientOwner>,
	clientId: number,
	socketId: string,
	userId: string,
): boolean {
	const owner = owners.get(clientId);
	if (owner?.socketId === socketId) {
		return true;
	}
	// A provider that reconnects keeps its client id but arrives on a new socket, often before the
	// server notices the old one is gone. The same user may take its client over; others may not.
	if (owner && owner.userId !== userId) {
		return false;
	}
	let owned = 0;
	for (const value of owners.values()) {
		if (value.socketId === socketId) {
			owned++;
		}
	}
	if (owned >= MAX_CLIENTS_PER_CONNECTION) {
		return false;
	}
	owners.set(clientId, { socketId, userId });
	return true;
}

function clampTimestamp(value: unknown, now: number): number | undefined {
	if (typeof value !== "number" || !Number.isFinite(value)) {
		return undefined;
	}
	// Peers outbid the newest timestamp they saw by one, so a bounded one cannot freeze them. Clocks
	// that run fast by less than the bound keep their timestamps, which the window itself still
	// compares against.
	return Math.min(value, now + MAX_PRESENTATION_CLOCK_SKEW_MS);
}

function sanitizeColor(value: unknown): string {
	return typeof value === "string" && COLOR_PATTERN.test(value) ? value : DEFAULT_COLOR;
}

function byteLength(value: unknown): number {
	try {
		return Buffer.byteLength(JSON.stringify(value) ?? "");
	} catch {
		return Number.POSITIVE_INFINITY;
	}
}

/**
 * Presence comes straight from clients, including read-only collaborators. Identity is
 * rewritten from the authenticated session so nobody can appear as someone else, colors are
 * limited to hex values because the editor writes them into `style` attributes, and
 * timestamps cannot be pushed into the future to win "newest state" comparisons forever.
 */
export function sanitizeAwarenessUpdate(
	{
		connection,
		context,
		documentName,
		socketId,
		states,
		removedClients,
	}: Pick<
		beforeHandleAwarenessPayload<CollabContext>,
		"connection" | "context" | "documentName" | "socketId" | "states" | "removedClients"
	>,
	now = Date.now(),
) {
	// Server-internal updates have no connection and are trusted.
	if (!connection || !context) {
		return;
	}

	const owners = ownersFor(documentName);
	for (const clientId of removedClients) {
		if (owners.get(clientId)?.socketId !== socketId) {
			removedClients.delete(clientId);
		}
	}

	for (const [clientId, state] of states) {
		if (
			!state ||
			typeof state !== "object" ||
			!claimClient(owners, clientId, socketId, context.userId) ||
			byteLength(state) > MAX_STATE_BYTES
		) {
			states.delete(clientId);
			continue;
		}

		if ("user" in state && state.user !== null) {
			const user: unknown = state.user;
			const fields = user && typeof user === "object" ? (user as Record<string, unknown>) : {};
			state.user = {
				id: context.userId,
				name: context.userName,
				image: context.userImage,
				color: sanitizeColor(fields.color),
				...("colorLight" in fields ? { colorLight: sanitizeColor(fields.colorLight) } : {}),
			};
		}

		if (context.readOnly && "presentation" in state) {
			// Their own windows on the same device still sync through a BroadcastChannel.
			delete state.presentation;
		}
		const presentation: unknown = state.presentation;
		if (presentation && typeof presentation === "object") {
			const fields = presentation as Record<string, unknown>;
			fields.userId = context.userId;
			clampPresentationView(fields);
			fields.updatedAt = clampTimestamp(fields.updatedAt, now);
			// Presentation windows follow whichever state has the newest of these.
			for (const key of ["viewUpdatedAt", "blankedUpdatedAt", "demoUpdatedAt"]) {
				if (key in fields) {
					fields[key] = clampTimestamp(fields[key], now);
				}
			}
		}

		const activeFile: unknown = state.activeFile;
		if (activeFile && typeof activeFile === "object") {
			const fields = activeFile as Record<string, unknown>;
			fields.updatedAt = clampTimestamp(fields.updatedAt, now);
		}
	}
}
