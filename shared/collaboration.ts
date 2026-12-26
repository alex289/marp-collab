export const PROJECT_PRESENCE_DOCUMENT_ID = "__presence";
export const DOCUMENT_CONTENT_KEY = "content";
export const FILES_CHANGED = "files-changed";
export const GIT_SYNC_FINISHED = "git-sync-finished";
export const GIT_SYNC_REJECTION_REASON = "Project is syncing with Git";
export const TOO_MANY_OPEN_DOCUMENTS_REASON = "Too many documents open";
/** Starts the close reason when the server refuses an edit. The client must drop its local copy. */
export const REJECTED_UPDATE_REASON_PREFIX = "Change not saved: ";

type ProjectDocumentIdentity = {
	projectId: string;
	fileId: string;
};

export function toDocumentName(projectId: string, fileId: string): string {
	return `project/${projectId}/${fileId}`;
}

export function parseProjectDocumentName(documentName: string): ProjectDocumentIdentity | null {
	const parts = documentName.split("/");
	if (parts[0] !== "project" || !parts[1]) {
		return null;
	}

	const fileParts = parts.slice(2);
	// Aliases such as `a.md/` or `dir//a.md` resolve to the same file on disk but would open as
	// separate live documents that overwrite each other's saves.
	if (
		fileParts.some(
			(part) =>
				!part || part === "." || part === ".." || part.includes("\\") || part.includes("\0"),
		)
	) {
		return null;
	}

	return {
		projectId: parts[1],
		fileId: fileParts.join("/"),
	};
}

export function documentBelongsToProject(documentName: string, projectId: string): boolean {
	return (
		parseProjectDocumentName(documentName)?.projectId === projectId &&
		documentName.startsWith(toDocumentName(projectId, ""))
	);
}

/** CodeMirror counts CRLF as one character and Yjs as two, which would misplace every edit. */
export function normalizeLineEndings(text: string): string {
	return text.replace(/\r\n?/g, "\n");
}

export type TextSplice = {
	index: number;
	deleteCount: number;
	insert: string;
};

const isLowSurrogate = (code: number) => code >= 0xdc00 && code <= 0xdfff;

/** Keep the shared prefix and suffix intact so Yjs preserves unaffected cursors and undo history. */
export function computeMinimalSplice(current: string, next: string): TextSplice | null {
	if (current === next) {
		return null;
	}

	const limit = Math.min(current.length, next.length);
	let start = 0;
	while (start < limit && current.charCodeAt(start) === next.charCodeAt(start)) {
		start += 1;
	}

	let suffix = 0;
	while (
		suffix < limit - start &&
		current.charCodeAt(current.length - 1 - suffix) === next.charCodeAt(next.length - 1 - suffix)
	) {
		suffix += 1;
	}

	// Yjs uses UTF-16 offsets. Keep surrogate pairs intact.
	if (start > 0 && isLowSurrogate(current.charCodeAt(start))) {
		start -= 1;
	}
	if (suffix > 0 && isLowSurrogate(current.charCodeAt(current.length - suffix))) {
		suffix -= 1;
	}

	return {
		index: start,
		deleteCount: current.length - start - suffix,
		insert: next.slice(start, next.length - suffix),
	};
}
