import type { beforeHandleAwarenessPayload } from "@hocuspocus/server";
import * as Y from "yjs";
import { DOCUMENT_CONTENT_KEY } from "../../../shared/collaboration.ts";
import {
	clampPresentationView,
	MAX_PRESENTATION_CLOCK_SKEW_MS,
} from "../../../shared/presentation-sync.ts";

export type CollabContext = {
	userId: string;
	sessionId: string;
	userName: string;
	userImage: string | null;
	readOnly: boolean;
};

/** One tab normally owns one Yjs client per document; allow a little slack for reconnects. */
const MAX_CLIENTS_PER_CONNECTION = 4;
const MAX_STATE_BYTES = 16 * 1024;
const COLOR_PATTERN = /^#[0-9a-f]{3,8}$/i;
const DEFAULT_COLOR = "#0ea5e9";

const MAX_DETACHED_CLIENTS_PER_USER = 16;

/** `socketId` is null once the connection closed; the client stays reserved for its user. */
type ClientOwner = { socketId: string | null; userId: string };

/** Document name → Yjs client id → owner. */
const clientOwners = new Map<string, Map<number, ClientOwner>>();

function ownersFor(documentName: string): Map<number, ClientOwner> {
	let owners = clientOwners.get(documentName);
	if (!owners) {
		owners = new Map();
		clientOwners.set(documentName, owners);
	}
	return owners;
}

/** Detached ids stay reserved for their user: a provider keeps its client id across reconnects. */
export function releaseAwarenessClients(documentName: string, socketId: string) {
	const owners = clientOwners.get(documentName);
	if (!owners) {
		return;
	}
	const users = new Set<string>();
	for (const [clientId, owner] of owners) {
		if (owner.socketId === socketId) {
			// Re-inserting orders the map by detach time; the loop skips the entry when it revisits it.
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

/** Call only once the document is unloaded, when no connections remain. */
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
	// Peers outbid the newest timestamp they saw by one, so a bounded one cannot freeze them.
	return Math.min(value, now + MAX_PRESENTATION_CLOCK_SKEW_MS);
}

function sanitizeColor(value: unknown): string {
	return typeof value === "string" && COLOR_PATTERN.test(value) ? value : DEFAULT_COLOR;
}

function parseId(value: unknown): { client: number; clock: number } | null | undefined {
	if (value === null || value === undefined) {
		return null;
	}
	if (typeof value !== "object") {
		return undefined;
	}
	const { client, clock } = value as Record<string, unknown>;
	return Number.isSafeInteger(client) &&
		Number.isSafeInteger(clock) &&
		(client as number) >= 0 &&
		(clock as number) >= 0
		? { client: client as number, clock: clock as number }
		: undefined;
}

/**
 * Peers' editors throw on malformed positions, so rebuild them in the shape the binding writes.
 * Not resolved here: that walks the text on every cursor move, and editors skip stray positions.
 */
function sanitizeCursorPosition(value: unknown): Y.RelativePosition | null {
	if (!value || typeof value !== "object") {
		return null;
	}
	const fields = value as Record<string, unknown>;
	const item = parseId(fields.item);
	const tname = fields.tname ?? null;
	const assoc = fields.assoc ?? 0;
	if (
		item === undefined ||
		(fields.type !== null && fields.type !== undefined) ||
		(tname !== null && tname !== DOCUMENT_CONTENT_KEY) ||
		(item === null && tname === null) ||
		!Number.isSafeInteger(assoc)
	) {
		return null;
	}
	return Y.createRelativePositionFromJSON({ type: null, tname, item, assoc });
}

function sanitizeCursor(value: unknown, document: Y.Doc): unknown {
	if (value === null || value === undefined) {
		return value;
	}
	// Documents without text, like presence, have no cursors.
	if (!document.share.has(DOCUMENT_CONTENT_KEY)) {
		return null;
	}
	const { anchor, head } = typeof value === "object" ? (value as Record<string, unknown>) : {};
	const sanitizedAnchor = sanitizeCursorPosition(anchor);
	const sanitizedHead = sanitizeCursorPosition(head);
	return sanitizedAnchor && sanitizedHead ? { anchor: sanitizedAnchor, head: sanitizedHead } : null;
}

function byteLength(value: unknown): number {
	try {
		return Buffer.byteLength(JSON.stringify(value) ?? "");
	} catch {
		return Number.POSITIVE_INFINITY;
	}
}

/**
 * Presence comes straight from clients. Identity is taken from the session, and colors must stay
 * hex because editors write them into `style` attributes.
 */
export function sanitizeAwarenessUpdate(
	{
		connection,
		context,
		document,
		documentName,
		socketId,
		states,
		removedClients,
	}: Pick<
		beforeHandleAwarenessPayload<CollabContext>,
		"context" | "documentName" | "socketId" | "states" | "removedClients"
	> & { connection?: unknown; document: Y.Doc },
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
			for (const key of ["viewUpdatedAt", "blankedUpdatedAt", "demoUpdatedAt"]) {
				if (key in fields) {
					fields[key] = clampTimestamp(fields[key], now);
				}
			}
		}

		if ("cursor" in state) {
			state.cursor = sanitizeCursor(state.cursor, document);
		}

		const activeFile: unknown = state.activeFile;
		if (activeFile && typeof activeFile === "object") {
			const fields = activeFile as Record<string, unknown>;
			fields.updatedAt = clampTimestamp(fields.updatedAt, now);
		}
	}
}
