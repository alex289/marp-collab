import { readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import * as Y from "yjs";
import {
	computeMinimalSplice,
	DOCUMENT_CONTENT_KEY,
	normalizeLineEndings,
	toDocumentName,
} from "../../../shared/collaboration.ts";
import { loadDocumentState } from "../collab/document-state.ts";
import { DOCUMENT_STATE_SUFFIX, documentStatePath } from "./document-state-path.ts";
import { getDeckFiles, getProjectDirectory, saveDocumentBinary } from "./storage.ts";

async function collectStateFiles(dir: string, prefix = ""): Promise<string[]> {
	const results: string[] = [];
	const entries = await readdir(join(dir, prefix), { withFileTypes: true }).catch(() => []);
	const subdirs: string[] = [];
	for (const entry of entries) {
		if (entry.name === ".git") {
			continue;
		}
		const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
		if (entry.isDirectory()) {
			subdirs.push(rel);
		} else if (entry.isFile() && entry.name.endsWith(DOCUMENT_STATE_SUFFIX)) {
			results.push(rel);
		}
	}
	if (subdirs.length > 0) {
		const nested = await Promise.all(subdirs.map((sub) => collectStateFiles(dir, sub)));
		for (const group of nested) {
			results.push(...group);
		}
	}
	return results;
}

/** Keep CRDT identities and record Git replacements as edits, so offline peers cannot reinsert old history. */
export async function reconcileProjectDocumentState(projectId: string): Promise<void> {
	const dir = await getProjectDirectory(projectId);
	const files = (await getDeckFiles(projectId)).filter((file) => file.type === "markdown");
	const states = new Set(files.map((file) => documentStatePath(file.id)));
	for (const file of files) {
		const name = toDocumentName(projectId, file.id);
		const existing = await loadDocumentState(name);
		const document = existing ?? new Y.Doc();
		try {
			const content = normalizeLineEndings(await readFile(join(dir, file.id), "utf8"));
			const text = document.getText(DOCUMENT_CONTENT_KEY);
			const current = text.toJSON();
			if (existing && current === content) {
				// Skip re-encoding and rewriting unchanged collaboration state.
				continue;
			}
			const splice = computeMinimalSplice(current, content);
			if (splice) {
				document.transact(() => {
					if (splice.deleteCount > 0) {
						text.delete(splice.index, splice.deleteCount);
					}
					if (splice.insert.length > 0) {
						text.insert(splice.index, splice.insert);
					}
				});
			}
			await saveDocumentBinary(name, Y.encodeStateAsUpdate(document));
		} finally {
			document.destroy();
		}
	}
	const existingStates = await collectStateFiles(dir);
	await Promise.all(
		existingStates.filter((file) => !states.has(file)).map((file) => rm(join(dir, file))),
	);
}
