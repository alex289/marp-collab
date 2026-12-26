import * as Y from "yjs";
import { DOCUMENT_CONTENT_KEY, normalizeLineEndings } from "../../../shared/collaboration.ts";
import { logger } from "../helpers/logger.ts";
import {
	deleteDocumentBinary,
	getDocumentBinary,
	getDocumentContent,
	saveDocumentBinary,
	saveDocumentContent,
} from "../projects/storage.ts";

/**
 * Deleting only the `\r` is safe to repeat on every load: it adds no items that could merge twice.
 * One delta keeps this linear, as each separate `text.delete` would search the document again.
 */
function removeCarriageReturns(document: Y.Doc): void {
	const text = document.getText(DOCUMENT_CONTENT_KEY);
	const content = text.toJSON();
	const delta: ({ retain: number } | { delete: number })[] = [];
	let position = 0;
	for (let end = content.indexOf("\n"); end !== -1; end = content.indexOf("\n", end + 1)) {
		let start = end;
		while (start > position && content[start - 1] === "\r") {
			start -= 1;
		}
		if (start === end) {
			continue;
		}
		if (start > position) {
			delta.push({ retain: start - position });
		}
		delta.push({ delete: end - start });
		position = end;
	}
	if (delta.length > 0) {
		text.applyDelta(delta);
	}
}

export async function loadDocumentState(documentName: string): Promise<Y.Doc | undefined> {
	const binary = await getDocumentBinary(documentName);
	if (!binary) {
		return undefined;
	}

	const document = new Y.Doc();
	try {
		Y.applyUpdate(document, binary);
		removeCarriageReturns(document);
		return document;
	} catch (error) {
		document.destroy();
		throw error;
	}
}

export async function loadProjectDocument(documentName: string): Promise<Y.Doc | undefined> {
	const saved = await loadDocumentState(documentName);
	if (saved) {
		return saved;
	}

	const content = await getDocumentContent(documentName);
	if (content === undefined) {
		return undefined;
	}

	const document = new Y.Doc();
	document.getText(DOCUMENT_CONTENT_KEY).insert(0, normalizeLineEndings(content));
	// Seeding again would create new CRDT identities, and a client reconnecting with the old ones
	// would merge the whole text in a second time.
	try {
		await saveDocumentBinary(documentName, Y.encodeStateAsUpdate(document), {
			createFolder: false,
		});
	} catch (error) {
		// Keep the deck readable, for example on a full disk.
		logger.warn({ err: error, documentName }, "collab could not save the initial document state");
	}
	// Loads hold no lock, so the file may be gone or replaced by now. State saved for the old text
	// would override whatever is stored under this name next.
	const current = await getDocumentContent(documentName);
	if (current === content) {
		return document;
	}
	document.destroy();
	await deleteDocumentBinary(documentName);
	return current === undefined ? undefined : loadProjectDocument(documentName);
}

export async function persistDocument(documentName: string, document: Y.Doc): Promise<void> {
	const binary = Y.encodeStateAsUpdate(document);
	const content = document.getText(DOCUMENT_CONTENT_KEY).toJSON();
	const saved = await getDocumentContent(documentName);
	// Saving an unedited deck must not turn its CRLF line endings into a change to commit.
	const textChanged = saved === undefined || normalizeLineEndings(saved) !== content;
	await Promise.all([
		saveDocumentBinary(documentName, binary),
		textChanged && saveDocumentContent(documentName, content),
	]);
}
