import {
	computeMinimalSplice,
	DOCUMENT_CONTENT_KEY,
	normalizeLineEndings,
} from "../../../shared/collaboration.ts";
import { collabServer } from "./hocuspocus.ts";
import { documentFileExists, getDocumentContent } from "../projects/storage.ts";
import { loadDocumentState, persistDocument } from "./document-state.ts";

/** Live edits take precedence over the saved text file. */
export async function getCurrentDocumentContent(documentName: string): Promise<string | undefined> {
	const live = collabServer.documents.get(documentName);
	return live
		? live.getText(DOCUMENT_CONTENT_KEY).toJSON()
		: await getDocumentContent(documentName);
}

/** Use the same CRDT-first order as a collab load. */
export async function getCollabDocumentContent(documentName: string): Promise<string | undefined> {
	const live = collabServer.documents.get(documentName);
	if (live) {
		return live.getText(DOCUMENT_CONTENT_KEY).toJSON();
	}
	// Check existence alongside .yjs load so we avoid reading and discarding the text file when .yjs exists.
	const [exists, document] = await Promise.all([
		documentFileExists(documentName),
		loadDocumentState(documentName),
	]);
	if (!exists) {
		document?.destroy();
		return undefined;
	}
	if (!document) {
		const content = await getDocumentContent(documentName);
		return content === undefined ? undefined : normalizeLineEndings(content);
	}
	try {
		return document.getText(DOCUMENT_CONTENT_KEY).toJSON();
	} finally {
		document.destroy();
	}
}

/**
 * Replaces the text as an edit. The saved CRDT state wins over the text file, so writing only the
 * file would be ignored and later overwritten. The caller must hold the project's write admission.
 */
export async function replaceDocumentContent(documentName: string, content: string): Promise<void> {
	const connection = await collabServer.openDirectConnection(documentName, { admittedWrite: true });
	try {
		const document = connection.document!;
		await connection.transact(() => {
			const text = document.getText(DOCUMENT_CONTENT_KEY);
			const splice = computeMinimalSplice(text.toJSON(), normalizeLineEndings(content));
			if (splice) {
				text.delete(splice.index, splice.deleteCount);
				text.insert(splice.index, splice.insert);
			}
		});
		// Hocuspocus only logs failed stores; persist here so the caller sees the error.
		await document.saveMutex.runExclusive(() => persistDocument(documentName, document));
	} finally {
		await connection.disconnect();
	}
}
