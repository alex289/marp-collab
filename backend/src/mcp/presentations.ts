import { createHash } from "node:crypto";
import { collabServer } from "../collab/hocuspocus.ts";
import { getCollabDocumentContent } from "../collab/document-content.ts";
import { broadcastFilesChanged, flushProjectFileDocument } from "../collab/project-events.ts";
import { getProjectAuthorization } from "../projects/access-policy.ts";
import { withProjectWrite } from "../projects/project-operations.ts";
import {
	computeMinimalSplice,
	DOCUMENT_CONTENT_KEY,
	normalizeLineEndings,
	toDocumentName,
} from "../../../shared/collaboration.ts";
import {
	createDocumentContent,
	documentFileExists,
	getDocumentContent,
	getProjectFileSize,
} from "../projects/storage.ts";
import {
	assertProjectStorageAvailable,
	writeWithinProjectLimits,
} from "../projects/storage-quota.ts";

export class PresentationToolError extends Error {}

export function requirePresentationAccess(projectId: string, userId: string, write = false): void {
	if (!getProjectAuthorization(projectId, userId, write ? "write" : "read").allowed) {
		throw new PresentationToolError("Project not found or access denied.");
	}
}

function contentRevision(content: string): string {
	return createHash("sha256").update(content).digest("hex");
}

export async function readPresentation(projectId: string, fileId: string, userId: string) {
	requirePresentationAccess(projectId, userId);
	// edit_presentation loads through Hocuspocus, so revisions must hash the same source.
	const content = await getCollabDocumentContent(toDocumentName(projectId, fileId));
	requirePresentationAccess(projectId, userId);
	if (content === undefined) {
		throw new PresentationToolError("File not found.");
	}
	return { projectId, fileId, content, revision: contentRevision(content) };
}

export function withProjectToolWrite<Result>(
	projectId: string,
	userId: string,
	write: () => Promise<Result>,
): Promise<Result> {
	requirePresentationAccess(projectId, userId, true);
	return withProjectWrite(
		projectId,
		() => {
			throw new PresentationToolError(
				"Project is syncing with Git. Try again after synchronization.",
			);
		},
		() => {
			requirePresentationAccess(projectId, userId, true);
			return write();
		},
	);
}

export function writePresentation(
	projectId: string,
	fileId: string,
	userId: string,
	source: string,
	expectedRevision?: string,
) {
	const content = normalizeLineEndings(source);
	return withProjectToolWrite(projectId, userId, async () => {
		const documentName = toDocumentName(projectId, fileId);
		if (expectedRevision === undefined) {
			await writeWithinProjectLimits(projectId, fileId, Buffer.byteLength(content), async () => {
				try {
					await createDocumentContent(documentName, content);
				} catch (error) {
					const code = error instanceof Error && "code" in error ? error.code : undefined;
					if (code === "EEXIST" || code === "ENOTDIR" || code === "EISDIR") {
						// A parent path that is a file can also make mkdir fail here.
						throw new PresentationToolError(
							(await getDocumentContent(documentName)) === undefined
								? "Path conflicts with an existing file or folder."
								: "File already exists. Read it before editing.",
						);
					}
					throw error;
				}
			});
			broadcastFilesChanged(projectId);
		} else {
			if (!(await documentFileExists(documentName))) {
				throw new PresentationToolError("File not found.");
			}
			if (Buffer.byteLength(content) > ((await getProjectFileSize(projectId, fileId)) ?? 0)) {
				await assertProjectStorageAvailable(projectId);
			}
			// Loading through Hocuspocus preserves the persisted CRDT and joins any live editors.
			const connection = await collabServer.openDirectConnection(documentName, {
				userId,
				admittedWrite: true,
			});
			try {
				await connection.transact((document) => {
					requirePresentationAccess(projectId, userId, true);
					const text = document.getText(DOCUMENT_CONTENT_KEY);
					const previous = text.toJSON();
					if (contentRevision(previous) !== expectedRevision) {
						throw new PresentationToolError("File changed. Read it again and reapply your edit.");
					}
					// Keep unchanged text in place to preserve its CRDT identities.
					const splice = computeMinimalSplice(previous, content);
					if (splice) {
						text.delete(splice.index, splice.deleteCount);
						text.insert(splice.index, splice.insert);
					}
				});
				// Git sync can disable store hooks while waiting for this write. Flush before disconnect
				// unloads the document, provided the backing file still exists.
				if (!(await documentFileExists(documentName))) {
					throw new PresentationToolError(
						"File was renamed, moved or deleted during the edit. List files and try again.",
					);
				}
				await flushProjectFileDocument(projectId, fileId);
			} finally {
				await connection.disconnect();
			}
		}
		return { projectId, fileId, revision: contentRevision(content) };
	});
}
