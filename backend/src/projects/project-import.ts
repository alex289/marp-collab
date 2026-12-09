import { buffer as readEntryStreamToBuffer } from "node:stream/consumers";
import { fromBufferPromise } from "yauzl";
import { getFileType, isEditableExtension } from "../helpers/file-allowlist.ts";
import { toDocumentName } from "../../../shared/collaboration.ts";
import {
	MAX_EDITABLE_FILE_BYTES,
	MAX_PROJECT_CONTENT_BYTES,
	MAX_PROJECT_FILE_BYTES,
	MAX_PROJECT_FILE_COUNT,
} from "./content-limits.ts";
import {
	isValidProjectFileLocation,
	saveDocumentContent,
	saveProjectFileFromStream,
} from "./storage.ts";

/** An import problem whose message is safe to show to the user. */
export class ImportValidationError extends Error {}

type ImportResult = {
	fileCount: number;
};

function isJunkEntryPath(fileName: string): boolean {
	if (fileName.startsWith("__MACOSX/")) {
		return true;
	}
	return fileName.split("/").some((segment) => segment.startsWith("."));
}

// Strip a common archive wrapper so its contents land at the project root.
function detectCommonTopLevelFolder(fileNames: string[]): string {
	if (fileNames.length === 0) {
		return "";
	}

	const [first, ...rest] = fileNames.map((name) => name.split("/")[0]);
	const allNested = fileNames.every((name) => name.includes("/"));
	if (allNested && first && rest.every((segment) => segment === first)) {
		return `${first}/`;
	}

	return "";
}

/** Deflate can expand about 1000:1; real decks of images and text come nowhere close. */
const MAX_COMPRESSION_RATIO = 100;
const MIN_RATIO_CHECKED_BYTES = 64 * 1024 * 1024;

export async function importProjectFromZip(
	projectId: string,
	zipData: Uint8Array,
	maxTotalBytes = MAX_PROJECT_CONTENT_BYTES,
): Promise<ImportResult> {
	// A view, not a copy: the upload is already held in memory once.
	const buffer = Buffer.from(zipData.buffer, zipData.byteOffset, zipData.byteLength);
	const maxUncompressedBytes = Math.min(
		maxTotalBytes,
		Math.max(MIN_RATIO_CHECKED_BYTES, zipData.byteLength * MAX_COMPRESSION_RATIO),
	);

	// Check entry limits and file types before writing any files.
	const validationZip = await fromBufferPromise(buffer, { lazyEntries: true, autoClose: true });
	let entryCount = 0;
	let totalUncompressedBytes = 0;
	const importableFileNames: string[] = [];

	for await (const entry of validationZip.eachEntry()) {
		entryCount++;
		if (entryCount > MAX_PROJECT_FILE_COUNT) {
			throw new ImportValidationError(
				`Zip file contains too many entries (limit: ${MAX_PROJECT_FILE_COUNT})`,
			);
		}

		if (entry.fileName.endsWith("/") || isJunkEntryPath(entry.fileName)) {
			continue;
		}

		const maxFileBytes = isEditableExtension(entry.fileName)
			? MAX_EDITABLE_FILE_BYTES
			: MAX_PROJECT_FILE_BYTES;
		if (entry.uncompressedSize > maxFileBytes) {
			throw new ImportValidationError(`File is too large: ${entry.fileName}`);
		}

		totalUncompressedBytes += entry.uncompressedSize;
		if (totalUncompressedBytes > MAX_PROJECT_CONTENT_BYTES) {
			throw new ImportValidationError("Zip file is too large when decompressed");
		}
		if (totalUncompressedBytes > maxTotalBytes) {
			throw new ImportValidationError(
				"Storage limit reached. Delete files or projects to free space.",
			);
		}
		if (totalUncompressedBytes > maxUncompressedBytes) {
			throw new ImportValidationError("Zip file expands too much when decompressed");
		}

		if (!getFileType(entry.fileName)) {
			throw new ImportValidationError(`File type not allowed: ${entry.fileName}`);
		}

		importableFileNames.push(entry.fileName);
	}

	if (importableFileNames.length === 0) {
		throw new ImportValidationError("Zip file contains no importable files");
	}

	const stripPrefix = detectCommonTopLevelFolder(importableFileNames);

	const extractionZip = await fromBufferPromise(buffer, { lazyEntries: true, autoClose: true });
	let fileCount = 0;

	for await (const entry of extractionZip.eachEntry()) {
		if (entry.fileName.endsWith("/") || isJunkEntryPath(entry.fileName)) {
			continue;
		}

		const fileId = stripPrefix ? entry.fileName.slice(stripPrefix.length) : entry.fileName;
		if (!fileId || !isValidProjectFileLocation(projectId, fileId)) {
			throw new ImportValidationError(`Zip entry has an unsafe path: ${entry.fileName}`);
		}

		const entryStream = await extractionZip.openReadStreamPromise(entry);
		if (isEditableExtension(fileId)) {
			const data = await readEntryStreamToBuffer(entryStream);
			await saveDocumentContent(toDocumentName(projectId, fileId), data.toString("utf8"));
		} else {
			// Binary entries can be hundreds of megabytes; stream them instead of buffering.
			await saveProjectFileFromStream(projectId, fileId, entryStream);
		}

		fileCount++;
	}

	return { fileCount };
}
