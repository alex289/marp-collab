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
import { registerProjectConnection, unregisterProjectConnection } from "./connections.ts";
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

function gitSyncRejection(): Error {
	// Hocuspocus forwards only `reason` to the client; the message alone becomes "permission-denied".
	return Object.assign(new Error(GIT_SYNC_REJECTION_REASON), { reason: GIT_SYNC_REJECTION_REASON });
}

export const collabServer = new Hocuspocus({
	timeout: 60_000,
	authenticationTimeout: 30_000,
	async onAuthenticate({
		requestHeaders,
		documentName,
		connectionConfig,
	}: {
		requestHeaders: Headers;
		documentName: string;
		connectionConfig: ConnectionConfiguration;
	}) {
		// Hocuspocus does not log exceptions from this hook.
		try {
			const session = await auth.api.getSession({ headers: requestHeaders });
			if (!session) {
				throw new Error("Unauthorized");
			}

			const parsed = parseProjectDocumentName(documentName);
			if (!parsed) {
				throw new Error("Invalid document name");
			}
			const { projectId, fileId } = parsed;
			if (fileId !== PROJECT_PRESENCE_DOCUMENT_ID && !isEditableExtension(fileId)) {
				throw new Error("Only text files can be opened in the editor");
			}

			const authorization = getProjectAuthorization(projectId, session.user.id, "read");
			if (!authorization.allowed) {
				throw new Error("Forbidden");
			}
			if (isSyncingProjectDocument(documentName)) {
				throw gitSyncRejection();
			}

			connectionConfig.readOnly = authorization.access.readOnly;
			reserveDocumentOpen(collabServer.documents.values(), session.user.id, documentName);

			return { userId: session.user.id };
		} catch (error) {
			logger.error({ err: error, documentName }, "collab onAuthenticate failed");
			throw error;
		}
	},
	// oxlint-disable-next-line require-await
	async connected({ socketId, documentName, context, connection }) {
		finishDocumentOpen(context.userId, documentName);
		registerProjectConnection({
			socketId,
			documentName,
			userId: context.userId,
			connection: connection.webSocket,
		});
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
		let summary = inspectUpdate(document, update);
		if (summary.insertedCharacters > 0) {
			try {
				await assertProjectStorageAvailable(parsed.projectId);
			} catch (error) {
				if (error instanceof StorageQuotaError) {
					throw new RejectedUpdateError(error.message);
				}
				throw error;
			}
			// Other connections' updates may have been applied while waiting.
			summary = inspectUpdate(document, update);
		}
		reserveUpdate(document, message, summary);
	},
	// oxlint-disable-next-line require-await
	async afterHandleMessage({ connection, document, documentName, update: message }) {
		releaseUpdate(message);
		if (dropPendingUpdates(document)) {
			logger.warn({ documentName }, "collab dropped changes that could not be applied");
			// The client resyncs, as when `inspectUpdate` refuses an update. 4205 is Hocuspocus's
			// ResetConnection, which it uses for errors thrown from beforeHandleMessage.
			connection.close({ code: 4205, reason: missingChanges().reason });
		}
	},
	// oxlint-disable-next-line require-await
	async onDisconnect({ socketId, documentName }) {
		unregisterProjectConnection(socketId, documentName);
	},
	async onLoadDocument({ documentName }: { documentName: string }) {
		// A connection authenticated just before a sync started must not load pre-sync content.
		if (isSyncingProjectDocument(documentName)) {
			throw gitSyncRejection();
		}
		try {
			if (isProjectPresenceDocument(documentName)) {
				return new Y.Doc();
			}

			const document = await loadProjectDocument(documentName);
			if (!document) {
				// Refuse to reopen a renamed or deleted file from a stale client connection.
				throw new Error(`Document not found: ${documentName}`);
			}
			if (dropPendingUpdates(document)) {
				logger.warn({ documentName }, "collab dropped saved changes that could not be applied");
			}

			return document;
		} catch (error) {
			logger.error({ err: error, documentName }, "collab onLoadDocument failed");
			throw error;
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
