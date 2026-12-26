import {
	lstat,
	mkdir,
	open,
	readdir,
	readFile,
	rename,
	rm,
	rmdir,
	stat,
	writeFile,
	type FileHandle,
} from "node:fs/promises";
import { createReadStream, createWriteStream, type Stats } from "node:fs";
import { randomUUID } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { dirname, extname, isAbsolute, join, resolve, sep } from "node:path";
import { Readable } from "node:stream";
import { ZipArchive, type ZipEntryData } from "archiver";
import { logger } from "../helpers/logger.ts";
import { getFileType, MARKDOWN_EXTENSIONS } from "../helpers/file-allowlist.ts";
import { parseProjectDocumentName } from "../../../shared/collaboration.ts";
import { DOCUMENT_STATE_SUFFIX, documentStatePath } from "./document-state-path.ts";

export type DeckFile = {
	id: string;
	label: string;
	type: "markdown" | "asset" | "folder";
};

const dataDir = resolve(process.cwd(), process.env.DATA_PATH ?? "data");
export const presentationsDir = resolve(dataDir, "presentations");

const projectIdRegex = new RegExp("^[a-zA-Z0-9-]+$");
function isValidProjectId(projectId: string): boolean {
	return projectIdRegex.test(projectId);
}

function isProjectRelativePath(path: string): boolean {
	if (path.length === 0 || isAbsolute(path)) {
		return false;
	}
	const parts = path.replace(/\\/g, "/").split("/");
	// Empty segments alias another path, and `.yjs` files hold internal collaboration state.
	return (
		!parts.some((part) => !part || part.startsWith(".")) &&
		!parts.at(-1)!.toLowerCase().endsWith(DOCUMENT_STATE_SUFFIX)
	);
}

function resolveContainedPath(projectId: string, path: string): string | null {
	const resolved = resolve(presentationsDir, projectId, path);
	return resolved.startsWith(presentationsDir + sep) ? resolved : null;
}

function resolveProjectFilePath(projectId: string, fileId: string): string | null {
	return isValidProjectId(projectId) && isProjectRelativePath(fileId)
		? resolveContainedPath(projectId, fileId)
		: null;
}

function resolveDocumentPath(documentName: string): string | null {
	const identity = parseProjectDocumentName(documentName);
	if (!identity) {
		if (documentName.startsWith("project/")) {
			throw new Error(`Invalid presentation file id: ${documentName}`);
		}
		return null;
	}

	const { projectId, fileId } = identity;
	if (!isValidProjectId(projectId) || !fileId) {
		return null;
	}

	if (!isProjectRelativePath(fileId)) {
		throw new Error(`Invalid presentation file id: ${fileId}`);
	}

	const filePath = resolveContainedPath(projectId, fileId);
	if (!filePath) {
		throw new Error(`Path traversal detected: ${fileId}`);
	}

	return filePath;
}

function isMissingFileError(error: unknown): boolean {
	return error instanceof Error && "code" in error && error.code === "ENOENT";
}

export function getProjectDirectoryPath(projectId: string): string {
	if (!isValidProjectId(projectId)) {
		throw new Error(`Invalid project id: ${projectId}`);
	}
	return resolve(presentationsDir, projectId);
}

export async function getProjectDirectory(projectId: string): Promise<string> {
	const dir = getProjectDirectoryPath(projectId);
	await mkdir(dir, { recursive: true });
	return dir;
}

const STORE_ONLY_ZIP_EXTENSIONS = new Set([
	".png",
	".jpg",
	".jpeg",
	".webp",
	".gif",
	".avif",
	".mp4",
	".webm",
	".ogv",
	".mov",
	".woff2",
	".woff",
]);

type WalkedEntry = {
	relativePath: string;
	fullPath: string;
	isDirectory: boolean;
	isFile: boolean;
	name: string;
};

async function walkProjectEntries(projectDir: string): Promise<WalkedEntry[]> {
	const results: WalkedEntry[] = [];

	async function visit(currentDir: string, prefix: string): Promise<void> {
		let entries;
		try {
			entries = await readdir(currentDir, { withFileTypes: true });
		} catch (error) {
			if (isMissingFileError(error)) {
				return;
			}
			throw error;
		}

		const subdirs: Array<{ dir: string; prefix: string }> = [];
		for (const entry of entries) {
			if (entry.name.startsWith(".")) {
				continue;
			}
			const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
			const fullPath = join(currentDir, entry.name);
			if (entry.isDirectory()) {
				results.push({
					relativePath,
					fullPath,
					isDirectory: true,
					isFile: false,
					name: entry.name,
				});
				subdirs.push({ dir: fullPath, prefix: relativePath });
			} else if (entry.isFile()) {
				results.push({
					relativePath,
					fullPath,
					isDirectory: false,
					isFile: true,
					name: entry.name,
				});
			}
		}

		if (subdirs.length > 0) {
			await Promise.all(subdirs.map((sub) => visit(sub.dir, sub.prefix)));
		}
	}

	await visit(projectDir, "");
	return results;
}

export async function getDeckFiles(projectId: string): Promise<DeckFile[]> {
	const projectDir = getProjectDirectoryPath(projectId);
	const entries = await walkProjectEntries(projectDir);

	return entries
		.filter(
			(entry) => entry.isDirectory || extname(entry.name).toLowerCase() !== DOCUMENT_STATE_SUFFIX,
		)
		.map((entry) => {
			if (entry.isDirectory) {
				return { id: entry.relativePath, label: entry.relativePath, type: "folder" as const };
			}
			return {
				id: entry.relativePath,
				label: entry.relativePath,
				type: getFileType(entry.relativePath) ?? ("asset" as const),
			};
		})
		.sort((a, b) => a.id.localeCompare(b.id));
}

export type ProjectContentUsage = {
	/** Files and folders, which both count toward the project's entry limit. */
	fileCount: number;
	/** Includes saved collaboration state, which grows with edit history. */
	totalBytes: number;
	fileBytes: Map<string, number>;
};

const LSTAT_CONCURRENCY = 32;

export async function getProjectContentUsage(projectId: string): Promise<ProjectContentUsage> {
	const projectDir = getProjectDirectoryPath(projectId);
	const entries = await walkProjectEntries(projectDir);
	const fileBytes = new Map<string, number>();
	let totalBytes = 0;
	let folderCount = 0;
	const files: WalkedEntry[] = [];

	for (const entry of entries) {
		if (entry.isDirectory) {
			folderCount += 1;
		} else if (entry.isFile) {
			files.push(entry);
		}
	}

	for (let offset = 0; offset < files.length; offset += LSTAT_CONCURRENCY) {
		const batch = files.slice(offset, offset + LSTAT_CONCURRENCY);
		const sizes = await Promise.all(
			batch.map(async (entry) => {
				try {
					return (await lstat(entry.fullPath)).size;
				} catch {
					// The file disappeared while counting.
					return 0;
				}
			}),
		);
		for (let i = 0; i < batch.length; i += 1) {
			const entry = batch[i]!;
			const size = sizes[i]!;
			totalBytes += size;
			// Saved collaboration state takes disk space but is not a project entry.
			if (extname(entry.name).toLowerCase() !== DOCUMENT_STATE_SUFFIX) {
				fileBytes.set(entry.relativePath, size);
			}
		}
	}

	return { fileCount: fileBytes.size + folderCount, totalBytes, fileBytes };
}

type ZipSourceEntry = {
	path: string;
	type: "directory" | "file";
	fullPath: string | null;
};

export async function createProjectZipStream(projectId: string): Promise<Readable> {
	const projectDir = await getProjectDirectory(projectId);
	const zipEntries: ZipSourceEntry[] = [];

	async function collectEntries(relativeDir: string): Promise<void> {
		const currentDir = resolve(projectDir, relativeDir);
		const entries = await readdir(currentDir, { withFileTypes: true });

		for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
			if (entry.name.startsWith(".")) {
				continue;
			}

			const relativePath = relativeDir ? `${relativeDir}/${entry.name}` : entry.name;
			const fullPath = resolve(projectDir, relativePath);
			if (!fullPath.startsWith(projectDir + sep)) {
				throw new Error(`Path traversal detected while exporting: ${relativePath}`);
			}

			if (entry.isDirectory()) {
				zipEntries.push({ path: relativePath, type: "directory", fullPath: null });
				await collectEntries(relativePath);
				continue;
			}

			if (!entry.isFile() || extname(entry.name).toLowerCase() === DOCUMENT_STATE_SUFFIX) {
				continue;
			}

			zipEntries.push({ path: relativePath, type: "file", fullPath });
		}
	}

	await collectEntries("");

	const archive = new ZipArchive({ zlib: { level: 6 } });

	for (const entry of zipEntries) {
		if (entry.type === "directory") {
			archive.append("", { name: `${entry.path}/`, type: "directory" });
			continue;
		}

		if (entry.fullPath) {
			const entryData: ZipEntryData = {
				name: entry.path,
				store: STORE_ONLY_ZIP_EXTENSIONS.has(extname(entry.path).toLowerCase()),
			};
			archive.file(entry.fullPath, entryData);
		}
	}

	// finalize() resolves only once the archive has been consumed, so awaiting it here deadlocks.
	void (async () => {
		try {
			await archive.finalize();
		} catch (error) {
			archive.destroy(error instanceof Error ? error : new Error(String(error)));
		}
	})();
	return archive;
}

export async function createProjectDir(projectId: string, dirPath: string): Promise<void> {
	if (!isValidProjectId(projectId)) {
		throw new Error(`Invalid project id: ${projectId}`);
	}

	if (!isProjectRelativePath(dirPath)) {
		throw new Error(`Invalid dir path: ${dirPath}`);
	}

	const dir = resolveContainedPath(projectId, dirPath);
	if (!dir) {
		throw new Error(`Path traversal detected: ${dirPath}`);
	}

	await mkdir(dir, { recursive: true });
}

export async function getDocumentContent(documentName: string): Promise<string | undefined> {
	const filePath = resolveDocumentPath(documentName);
	if (!filePath) {
		return undefined;
	}

	try {
		return await readFile(filePath, "utf8");
	} catch (error) {
		// A directory, a path below a regular file or an overlong name is not a document.
		if (
			isMissingFileError(error) ||
			(error instanceof Error &&
				"code" in error &&
				["EISDIR", "ENOTDIR", "ENAMETOOLONG"].includes(String(error.code)))
		) {
			return undefined;
		}

		throw error;
	}
}

export async function getDocumentBinary(documentName: string): Promise<Uint8Array | undefined> {
	const filePath = resolveDocumentPath(documentName);
	if (!filePath) {
		return undefined;
	}

	try {
		const buf = await readFile(documentStatePath(filePath));
		return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
	} catch (error) {
		if (isMissingFileError(error)) {
			return undefined;
		}

		throw error;
	}
}

export async function getDocumentFileStats(documentName: string): Promise<Stats | undefined> {
	const filePath = resolveDocumentPath(documentName);
	if (!filePath) {
		return undefined;
	}
	const info = await getFileStatsSafe(filePath);
	return info?.isFile() ? info : undefined;
}

export async function documentFileExists(documentName: string): Promise<boolean> {
	const filePath = resolveDocumentPath(documentName);
	if (!filePath) {
		return false;
	}

	return (await getFileStatsSafe(filePath))?.isFile() ?? false;
}

/**
 * The hidden temp file stays out of listings, Git sync and exports. Its name omits the target's,
 * so names near the file system's length limit still save.
 */
async function writeFileAtomically(filePath: string, data: string | Uint8Array): Promise<void> {
	const tempPath = join(dirname(filePath), `.${randomUUID()}.tmp`);
	try {
		await writeFile(tempPath, data);
		await rename(tempPath, filePath);
	} catch (error) {
		await rm(tempPath, { force: true });
		throw error;
	}
}

export async function saveDocumentContent(documentName: string, content: string): Promise<void> {
	const filePath = resolveDocumentPath(documentName);
	if (!filePath) {
		return;
	}

	await mkdir(dirname(filePath), { recursive: true });
	await writeFileAtomically(filePath, content);
}

/** Create without ever overwriting a presentation another client just created. */
export async function createDocumentContent(documentName: string, content: string): Promise<void> {
	const filePath = resolveDocumentPath(documentName);
	if (!filePath) {
		throw new Error("Invalid document name");
	}
	if (!(await documentFileExists(documentName))) {
		// State left behind by an earlier file of this name would override the new content.
		await deleteDocumentBinary(documentName);
	}
	await mkdir(dirname(filePath), { recursive: true });
	const file = await open(filePath, "wx");
	try {
		await file.writeFile(content);
	} catch (error) {
		// Don't leave a truncated deck behind, for example on a full disk.
		await rm(filePath, { force: true });
		throw error;
	} finally {
		await file.close();
	}
}

export async function saveDocumentBinary(
	documentName: string,
	data: Uint8Array,
	{ createFolder = true } = {},
): Promise<void> {
	const filePath = resolveDocumentPath(documentName);
	if (!filePath) {
		return;
	}

	if (createFolder) {
		await mkdir(dirname(filePath), { recursive: true });
	}
	await writeFileAtomically(documentStatePath(filePath), data);
}

export async function deleteDocumentBinary(documentName: string): Promise<void> {
	const filePath = resolveDocumentPath(documentName);
	if (filePath) {
		await rm(documentStatePath(filePath), { force: true });
	}
}

export function isValidProjectFileLocation(projectId: string, fileId: string): boolean {
	return resolveProjectFilePath(projectId, fileId) !== null;
}

export async function getProjectFileStats(projectId: string, fileId: string) {
	const filePath = resolveProjectFilePath(projectId, fileId);
	const info = filePath ? await getFileStatsSafe(filePath) : undefined;
	return info?.isFile() ? info : undefined;
}

export async function getProjectFileSize(
	projectId: string,
	fileId: string,
): Promise<number | undefined> {
	return (await getProjectFileStats(projectId, fileId))?.size;
}

export async function readProjectFile(
	projectId: string,
	fileId: string,
): Promise<Uint8Array<ArrayBuffer> | undefined> {
	const filePath = resolveProjectFilePath(projectId, fileId);
	if (!filePath) {
		return undefined;
	}

	try {
		const buf = await readFile(filePath);
		if (
			buf.byteOffset === 0 &&
			buf.byteLength === buf.buffer.byteLength &&
			buf.buffer instanceof ArrayBuffer
		) {
			return new Uint8Array(buf.buffer, 0, buf.byteLength);
		}
		return new Uint8Array(buf);
	} catch (error) {
		if (isMissingFileError(error)) {
			return undefined;
		}

		throw error;
	}
}

export type OpenedProjectFileHandle = {
	handle: FileHandle;
	size: number;
	mtimeMs: number;
};

/**
 * Opens a single file handle and reads its metadata via fstat, so subsequent
 * streaming reads the exact inode whose size was reported in Content-Length.
 */
export async function openProjectFileHandle(
	projectId: string,
	fileId: string,
): Promise<OpenedProjectFileHandle | undefined> {
	const filePath = resolveProjectFilePath(projectId, fileId);
	if (!filePath) {
		return undefined;
	}

	let handle: FileHandle;
	try {
		handle = await open(filePath, "r");
	} catch {
		return undefined;
	}

	try {
		const fileStat = await handle.stat();
		if (!fileStat.isFile()) {
			await handle.close();
			return undefined;
		}
		return {
			handle,
			size: fileStat.size,
			mtimeMs: fileStat.mtimeMs,
		};
	} catch {
		await handle.close().catch(() => undefined);
		return undefined;
	}
}

export function createBoundedProjectFileStream(
	opened: OpenedProjectFileHandle,
	range?: { start: number; end: number },
): Readable {
	const start = range ? range.start : 0;
	const end = range ? range.end : opened.size - 1;
	return opened.handle.createReadStream({ start, end, autoClose: true });
}

type OpenedProjectFile = {
	stream: Readable;
	size: number;
	mtimeMs: number;
};

export async function openProjectFile(
	projectId: string,
	fileId: string,
): Promise<OpenedProjectFile | undefined> {
	const filePath = resolveProjectFilePath(projectId, fileId);
	if (!filePath) {
		return undefined;
	}

	let fileStat: Stats;
	try {
		fileStat = await stat(filePath);
	} catch {
		return undefined;
	}
	if (!fileStat.isFile()) {
		return undefined;
	}

	return {
		stream: createReadStream(filePath),
		size: fileStat.size,
		mtimeMs: fileStat.mtimeMs,
	};
}

function isValidProjectBasename(name: string): boolean {
	const trimmed = name.trim();
	return (
		trimmed.length > 0 &&
		trimmed.length <= 255 &&
		trimmed === name &&
		!trimmed.includes("/") &&
		!trimmed.includes("\\") &&
		!trimmed.includes("..") &&
		/^[\w\-. ]+$/.test(trimmed)
	);
}

function getParentFolder(fileId: string): string {
	const normalized = fileId.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
	const lastSlash = normalized.lastIndexOf("/");
	return lastSlash === -1 ? "" : normalized.slice(0, lastSlash);
}

function getRenamedSiblingId(fileId: string, name: string): string | null {
	if (!isValidProjectBasename(name)) {
		return null;
	}

	const parentFolder = getParentFolder(fileId);
	return parentFolder ? `${parentFolder}/${name}` : name;
}

async function getFileStatsSafe(path: string): Promise<Stats | undefined> {
	try {
		return await lstat(path);
	} catch {
		return undefined;
	}
}

async function isRenamePossible(
	sourcePath: string,
	destPath: string,
	expectedType: "file" | "dir",
): Promise<boolean> {
	const [sourceStat, destStat] = await Promise.all([
		getFileStatsSafe(sourcePath),
		getFileStatsSafe(destPath),
	]);
	if (!sourceStat) {
		return false;
	}
	if (expectedType === "file" && !sourceStat.isFile()) {
		return false;
	}
	if (expectedType === "dir" && !sourceStat.isDirectory()) {
		return false;
	}

	return (
		destStat === undefined || (destStat.dev === sourceStat.dev && destStat.ino === sourceStat.ino)
	);
}

export function isMarkdownFileId(fileId: string): boolean {
	return MARKDOWN_EXTENSIONS.has(extname(fileId).toLowerCase());
}

export async function saveProjectFile(
	projectId: string,
	fileId: string,
	data: Uint8Array,
	flag?: "wx",
): Promise<void> {
	const filePath = resolveProjectFilePath(projectId, fileId);
	if (!filePath) {
		throw new Error(`Invalid project file path: ${fileId}`);
	}

	await mkdir(dirname(filePath), { recursive: true });
	if (flag) {
		await writeFile(filePath, data, { flag });
		return;
	}
	await writeFileAtomically(filePath, data);
}

export async function saveProjectFileFromStream(
	projectId: string,
	fileId: string,
	source: Readable,
): Promise<void> {
	const filePath = resolveProjectFilePath(projectId, fileId);
	if (!filePath) {
		source.destroy();
		throw new Error(`Invalid project file path: ${fileId}`);
	}

	await mkdir(dirname(filePath), { recursive: true });
	await pipeline(source, createWriteStream(filePath));
}

export async function relocateProjectEntry(
	projectId: string,
	sourceId: string,
	destinationId: string,
	kind: "file" | "dir",
): Promise<string | null> {
	const sourcePath = resolveProjectFilePath(projectId, sourceId);
	const destPath = resolveProjectFilePath(projectId, destinationId);
	if (!sourcePath || !destPath || destPath.startsWith(sourcePath + sep)) {
		return null;
	}

	if (!(await isRenamePossible(sourcePath, destPath, kind))) {
		return null;
	}
	if (sourcePath === destPath) {
		return destinationId;
	}

	const sourceState = documentStatePath(sourcePath);
	const destState = documentStatePath(destPath);
	const hasState = kind === "file" && ((await getFileStatsSafe(sourceState))?.isFile() ?? false);
	if (kind === "file" && (await getFileStatsSafe(destState))) {
		if (!hasState || !(await isRenamePossible(sourceState, destState, "file"))) {
			return null;
		}
	}
	try {
		await rename(sourcePath, destPath);
	} catch (error) {
		if (
			isMissingFileError(error) ||
			(error instanceof Error &&
				"code" in error &&
				(error.code === "ENOTDIR" || error.code === "EINVAL"))
		) {
			return null;
		}
		throw error;
	}
	if (kind === "file") {
		try {
			await rename(sourceState, destState);
		} catch (error) {
			// A document that is loading can save or remove its state at any time.
			if (!isMissingFileError(error)) {
				await rename(destPath, sourcePath);
				throw error;
			}
		}
	}
	return destinationId;
}

export function moveProjectFile(
	projectId: string,
	fileId: string,
	destinationFolder: string,
): Promise<string | null> {
	const basename = fileId.split("/").at(-1)!;
	const destinationId = destinationFolder ? `${destinationFolder}/${basename}` : basename;
	return relocateProjectEntry(projectId, fileId, destinationId, "file");
}

export function renameProjectFile(
	projectId: string,
	fileId: string,
	name: string,
): Promise<string | null> {
	const id = getRenamedSiblingId(fileId, name);
	if (!id || !getFileType(name) || extname(name).toLowerCase() !== extname(fileId).toLowerCase()) {
		return Promise.resolve(null);
	}
	return relocateProjectEntry(projectId, fileId, id, "file");
}

export function renameProjectFolder(
	projectId: string,
	folderPath: string,
	name: string,
): Promise<string | null> {
	const id = getRenamedSiblingId(folderPath, name);
	return id ? relocateProjectEntry(projectId, folderPath, id, "dir") : Promise.resolve(null);
}

export async function isProjectFolderEmpty(
	projectId: string,
	folderPath: string,
): Promise<boolean> {
	const dirPath = resolveProjectFilePath(projectId, folderPath);
	if (!dirPath) {
		return true;
	}

	try {
		return (await readdir(dirPath)).length === 0;
	} catch (error) {
		if (
			isMissingFileError(error) ||
			(error instanceof Error && "code" in error && error.code === "ENOTDIR")
		) {
			return true;
		}
		throw error;
	}
}

export async function deleteProjectFolder(
	projectId: string,
	folderPath: string,
	recursive = true,
): Promise<boolean> {
	const dirPath = resolveProjectFilePath(projectId, folderPath);
	if (!dirPath) {
		return false;
	}

	try {
		if (recursive) {
			if (!(await lstat(dirPath)).isDirectory()) {
				return false;
			}
			// A document that is loading may add its state while the folder is being emptied.
			await rm(dirPath, { recursive: true, maxRetries: 3 });
		} else {
			await rmdir(dirPath);
		}
		return true;
	} catch (error) {
		if (
			isMissingFileError(error) ||
			(error instanceof Error && "code" in error && error.code === "ENOTDIR")
		) {
			return false;
		}
		throw error;
	}
}

export async function deleteProjectFile(projectId: string, fileId: string): Promise<boolean> {
	const filePath = resolveProjectFilePath(projectId, fileId);
	if (!filePath) {
		return false;
	}

	try {
		await rm(filePath);
	} catch (error) {
		if (isMissingFileError(error)) {
			return false;
		}
		throw error;
	}

	try {
		await rm(documentStatePath(filePath));
	} catch {
		// .yjs companion may not exist for files that were never collab-edited
	}

	return true;
}

function coverCacheDirectory(projectId: string) {
	if (!isValidProjectId(projectId)) {
		throw new Error(`Invalid project id: ${projectId}`);
	}
	return join(dataDir, "cache", "covers", projectId);
}

export async function readCoverCache(projectId: string, maxBytes: number) {
	const dir = coverCacheDirectory(projectId);
	const path = join(dir, "cover.jpg");
	const info = await getFileStatsSafe(path);
	if (!info?.isFile() || !info.size || info.size > maxBytes) {
		return;
	}
	const metadata = await readFile(join(dir, "cover.json"), "utf8");
	const image = await readFile(path);
	return { metadata, image };
}

export async function writeCoverCache(projectId: string, metadata: string, image: Uint8Array) {
	const dir = coverCacheDirectory(projectId);
	await mkdir(dir, { recursive: true });
	// A project may have been deleted while Chromium was taking the screenshot.
	if (!(await getFileStatsSafe(getProjectDirectoryPath(projectId)))?.isDirectory()) {
		await rm(dir, { recursive: true, force: true });
		return;
	}
	await writeFileAtomically(join(dir, "cover.jpg"), image);
	await writeFileAtomically(join(dir, "cover.json"), metadata);
}

export async function deleteProjectDirectory(projectId: string): Promise<void> {
	await rm(getProjectDirectoryPath(projectId), { recursive: true, force: true });
	try {
		await rm(coverCacheDirectory(projectId), { recursive: true, force: true });
	} catch (error) {
		logger.warn({ err: error, projectId }, "Could not remove cached cover");
	}
}

export async function commitStagedProjectDirectory(
	stagingId: string,
	projectId: string,
): Promise<void> {
	if (!isValidProjectId(stagingId) || !isValidProjectId(projectId)) {
		throw new Error("Invalid project id");
	}

	const sourceDir = resolve(presentationsDir, stagingId);
	const destDir = resolve(presentationsDir, projectId);
	if (
		!sourceDir.startsWith(presentationsDir + sep) ||
		!destDir.startsWith(presentationsDir + sep)
	) {
		throw new Error("Path traversal detected");
	}

	await rename(sourceDir, destDir);
}
