import { type ConnectionConfiguration, Hocuspocus } from "@hocuspocus/server";
import * as Y from "yjs";
import {
	GIT_SYNC_REJECTION_REASON,
	PROJECT_PRESENCE_DOCUMENT_ID,
	parseProjectDocumentName,
} from "../../../shared/collaboration.ts";
import { documentFileExists } from "../projects/storage.ts";
import { loadProjectDocument, persistDocument } from "./document-state.ts";
import { isEditableExtension } from "../helpers/file-allowlist.ts";
import { assertProjectStorageAvailable, StorageQuotaError } from "../projects/storage-quota.ts";
import { auth } from "../auth.ts";
import { getProjectAuthorization } from "../projects/access-policy.ts";
import { registerProjectConnection } from "./connections.ts";
import { findEndedSessionIds } from "../db/models/session.ts";
import { startCollabSessionSweep } from "./session-sweep.ts";
import { clientIp } from "../auth/audit.ts";
import { auditLog } from "../helpers/audit-log.ts";
import { logger } from "../helpers/logger.ts";
import { isProjectSyncing } from "../projects/project-operations.ts";
import { finishDocumentOpen, reserveDocumentOpen } from "./open-documents.ts";
import {
	dropPendingUpdates,
	inspectUpdate,
	missingChanges,
	readMessageUpdate,
	RejectedUpdateError,
	releaseUpdate,
	reserveUpdate,
} from "./update-limits.ts";
import {
	type CollabContext,
	forgetAwarenessClients,
	releaseAwarenessClients,
	sanitizeAwarenessUpdate,
} from "./awareness.ts";

function isProjectPresenceDocument(documentName: string): boolean {
	const parsed = parseProjectDocumentName(documentName);
	return parsed?.fileId === PROJECT_PRESENCE_DOCUMENT_ID;
}

function isSyncingProjectDocument(documentName: string): boolean {
	const parsed = parseProjectDocumentName(documentName);
	return (
		parsed !== null &&
		parsed.fileId !== PROJECT_PRESENCE_DOCUMENT_ID &&
		isProjectSyncing(parsed.projectId)
	);
}

/** Message stays empty: Hocuspocus prints every hook error that has a message, with its stack. */
class CollabAccessDenied extends Error {
	readonly detail: string;

	constructor(detail: string) {
		super();
		this.detail = detail;
	}
}

export const MAX_ACCESS_DENIALS_PER_CONNECTION = 20;

export class CollabAccessDenials {
	readonly #closeConnection: () => void;
	readonly #limit: number;
	#count = 0;

	constructor(closeConnection: () => void, limit = MAX_ACCESS_DENIALS_PER_CONNECTION) {
		this.#closeConnection = closeConnection;
		this.#limit = limit;
	}

	/** Returns true when this denial reached the limit and closed the connection. */
	record(): boolean {
		this.#count += 1;
		if (this.#count !== this.#limit) {
			return false;
		}
		this.#closeConnection();
		return true;
	}
}

export type CollabConnectionContext = Partial<CollabContext> & {
	accessDenials?: CollabAccessDenials;
	/** Set only by server-side writes that hold `beginProjectWrite`, which a Git sync waits for. */
	admittedWrite?: true;
};

function isAuthenticated(
	context: CollabConnectionContext,
): context is CollabConnectionContext & CollabContext {
	return context.userId !== undefined;
}

export function handleAuthenticationFailure(
	error: unknown,
	{
		documentName,
		userId,
		context,
		requestHeaders,
	}: {
		documentName: string;
		userId?: string;
		context?: CollabConnectionContext;
		requestHeaders?: Headers;
	},
): void {
	if (error instanceof CollabAccessDenied) {
		logger.debug({ documentName, userId, reason: error.detail }, "collab access denied");
		if (context?.accessDenials?.record()) {
			auditLog({
				event: "collab.access_denied_limit",
				outcome: "failure",
				actorUserId: userId,
				ip: clientIp(requestHeaders),
				detail: { reason: error.detail },
			});
		}
		return;
	}
	if ((error as { reason?: unknown } | undefined)?.reason === GIT_SYNC_REJECTION_REASON) {
		// Clients retry until the sync finishes, so this is not counted as a denial.
		logger.debug({ documentName }, "collab document is syncing with Git");
		return;
	}
	logger.error({ err: error, documentName }, "collab onAuthenticate failed");
}

function gitSyncRejection(): Error {
	// Hocuspocus forwards only `reason` to the client; the message alone becomes "permission-denied".
	// Clients retry every second during a sync; an empty message keeps Hocuspocus from printing it.
	return Object.assign(new Error(), { reason: GIT_SYNC_REJECTION_REASON });
}

let stopSessionSweep: (() => void) | undefined;
const documentEditRevisions = new WeakMap<Y.Doc, number>();
const trackedDocuments = new WeakSet<Y.Doc>();

function trackDocumentRevisions(document: Y.Doc): void {
	if (trackedDocuments.has(document)) {
		return;
	}
	trackedDocuments.add(document);
	document.on("update", () => {
		documentEditRevisions.set(document, (documentEditRevisions.get(document) ?? 0) + 1);
	});
}

function getDocumentEditRevision(document: Y.Doc): number {
	return documentEditRevisions.get(document) ?? 0;
}

export const collabServer = new Hocuspocus({
	timeout: 60_000,
	authenticationTimeout: 30_000,
	async onAuthenticate({
		requestHeaders,
		documentName,
		connectionConfig,
		context,
	}: {
		requestHeaders: Headers;
		documentName: string;
		connectionConfig: ConnectionConfiguration;
		context: CollabConnectionContext;
	}) {
		let userId: string | undefined;
		try {
			// The cookie cache would accept a session for up to a minute after it was revoked.
			const session = await auth.api.getSession({
				headers: requestHeaders,
				query: { disableCookieCache: true },
			});
			if (!session) {
				throw new CollabAccessDenied("Unauthorized");
			}
			userId = session.user.id;

			const parsed = parseProjectDocumentName(documentName);
			if (!parsed) {
				throw new CollabAccessDenied("Invalid document name");
			}
			const { projectId, fileId } = parsed;
			if (fileId !== PROJECT_PRESENCE_DOCUMENT_ID && !isEditableExtension(fileId)) {
				throw new CollabAccessDenied("Only text files can be opened in the editor");
			}

			const authorization = getProjectAuthorization(projectId, userId, "read");
			if (!authorization.allowed) {
				throw new CollabAccessDenied("Forbidden");
			}
			if (isSyncingProjectDocument(documentName)) {
				throw gitSyncRejection();
			}

			// Presence only carries awareness and is never stored, so Yjs writes would only grow memory.
			connectionConfig.readOnly =
				authorization.access.readOnly || fileId === PROJECT_PRESENCE_DOCUMENT_ID;
			reserveDocumentOpen(collabServer.documents.values(), session.user.id, documentName);

			return {
				userId: session.user.id,
				sessionId: session.session.id,
				userName: session.user.name || session.user.email,
				userImage: session.user.image ?? null,
				readOnly: authorization.access.readOnly,
			} satisfies CollabContext;
		} catch (error) {
			handleAuthenticationFailure(error, { documentName, userId, context, requestHeaders });
			throw error;
		}
	},
	// oxlint-disable-next-line require-await
	async connected({ socketId, documentName, context, connection, connectionConfig }) {
		// Hocuspocus connects a document only after onAuthenticate returned the user.
		if (!isAuthenticated(context)) {
			return;
		}
		finishDocumentOpen(context.userId, documentName);
		// Hocuspocus still applies updates queued before the socket closed; read-only rejects them.
		const revoke = () => {
			connection.readOnly = true;
			connection.webSocket.close();
		};
		const unregister = registerProjectConnection({
			socketId,
			documentName,
			userId: context.userId,
			sessionId: context.sessionId,
			connection: { close: revoke },
		});
		connection.onClose(unregister);
		// Access or the session may have changed while the document loaded, before this connection
		// was registered for revocation.
		let stillAllowed = false;
		try {
			const parsed = parseProjectDocumentName(documentName);
			const authorization = parsed
				? getProjectAuthorization(parsed.projectId, context.userId, "read")
				: undefined;
			stillAllowed =
				!!authorization?.allowed &&
				!(authorization.access.readOnly && !connectionConfig.readOnly) &&
				findEndedSessionIds([context.sessionId]).length === 0;
		} catch (error) {
			// Without an answer, the connection must not keep its write access.
			logger.error({ err: error, documentName }, "collab access re-check failed");
		}
		if (!stillAllowed) {
			revoke();
		}
	},
	// oxlint-disable-next-line require-await
	async onListen() {
		stopSessionSweep ??= startCollabSessionSweep();
	},
	// oxlint-disable-next-line require-await
	async onDestroy() {
		stopSessionSweep?.();
		stopSessionSweep = undefined;
	},
	async beforeHandleMessage({ connection, document, documentName, update: message }) {
		const parsed = parseProjectDocumentName(documentName);
		// Hocuspocus never applies updates from read-only connections.
		if (!parsed || parsed.fileId === PROJECT_PRESENCE_DOCUMENT_ID || connection.readOnly) {
			return;
		}
		const update = readMessageUpdate(message);
		if (!update) {
			return;
		}
		trackDocumentRevisions(document);
		let summary = inspectUpdate(document, update);
		if (summary.insertedCharacters > 0) {
			const revisionBefore = getDocumentEditRevision(document);
			try {
				await assertProjectStorageAvailable(parsed.projectId);
			} catch (error) {
				if (error instanceof StorageQuotaError) {
					throw new RejectedUpdateError(error.message);
				}
				throw error;
			}
			// Re-inspect only if another edit was applied while waiting on storage checks.
			if (getDocumentEditRevision(document) !== revisionBefore) {
				summary = inspectUpdate(document, update);
			}
		}
		reserveUpdate(document, message, summary);
	},
	// oxlint-disable-next-line require-await
	async afterHandleMessage({ connection, document, documentName, update: message }) {
		releaseUpdate(message);
		if (dropPendingUpdates(document)) {
			logger.warn({ documentName }, "collab dropped changes that could not be applied");
			// 4205 is Hocuspocus's ResetConnection; the missing-changes reason makes the client resync.
			connection.close({ code: 4205, reason: missingChanges().reason });
		}
	},
	// oxlint-disable-next-line require-await
	async beforeHandleAwareness(payload) {
		const { context } = payload;
		// Hocuspocus handles awareness only after onAuthenticate filled in the context.
		if (context && !isAuthenticated(context)) {
			payload.states.clear();
			payload.removedClients.clear();
			return;
		}
		sanitizeAwarenessUpdate({ ...payload, context });
	},
	// oxlint-disable-next-line require-await
	async onDisconnect({ socketId, documentName }) {
		releaseAwarenessClients(documentName, socketId);
	},
	// oxlint-disable-next-line require-await
	async afterUnloadDocument({ documentName }) {
		forgetAwarenessClients(documentName);
	},
	async onLoadDocument({
		documentName,
		context,
	}: {
		documentName: string;
		context: CollabConnectionContext;
	}) {
		// A connection authenticated just before a sync started must not load pre-sync content.
		if (!context.admittedWrite && isSyncingProjectDocument(documentName)) {
			throw gitSyncRejection();
		}
		try {
			if (isProjectPresenceDocument(documentName)) {
				return new Y.Doc();
			}

			const document = await loadProjectDocument(documentName);
			if (!document) {
				// Refuse to reopen a renamed or deleted file from a stale client connection.
				logger.debug({ documentName }, "collab document not found");
				throw new CollabAccessDenied("Document not found");
			}
			if (dropPendingUpdates(document)) {
				logger.warn({ documentName }, "collab dropped saved changes that could not be applied");
			}

			return document;
		} catch (error) {
			if (error instanceof CollabAccessDenied) {
				throw error;
			}
			logger.error({ err: error, documentName }, "collab onLoadDocument failed");
			// Hocuspocus prints hook error messages unescaped, so only the log line above carries details.
			throw new Error();
		}
	},
	async onStoreDocument({ documentName, document }: { documentName: string; document: Y.Doc }) {
		try {
			// Git sync flushes documents itself before closing them; later stores would overwrite pulled files.
			if (isProjectPresenceDocument(documentName) || isSyncingProjectDocument(documentName)) {
				return;
			}

			if (!(await documentFileExists(documentName))) {
				// A pending store must not recreate a renamed or deleted file.
				return;
			}

			await persistDocument(documentName, document);
		} catch (error) {
			logger.error({ err: error, documentName }, "collab onStoreDocument failed");
			throw error;
		}
	},
});
