import { randomUUID } from "node:crypto";
import { copyFile, lstat, mkdir, open, readdir, rename, rm, rmdir, stat } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { getFileType, isEditableExtension } from "../helpers/file-allowlist.ts";
import {
	MAX_EDITABLE_FILE_BYTES,
	MAX_PROJECT_CONTENT_BYTES,
	MAX_PROJECT_FILE_BYTES,
	MAX_PROJECT_FILE_COUNT,
} from "./content-limits.ts";
import { documentStatePath } from "./document-state-path.ts";

export class ProjectGitContentError extends Error {}

/** Pulled documents are loaded into memory to update their collaboration state. */
export const MAX_GIT_DOCUMENT_BYTES = MAX_EDITABLE_FILE_BYTES;
const MAX_GIT_DOCUMENTS_TOTAL_BYTES = 100 * 1024 * 1024; // 100 MB

/** Hidden files, Git metadata, collaboration state and unsupported types stay private. */
async function supportedFiles(dir: string, prefix = ""): Promise<string[]> {
	const files: string[] = [];
	for (const entry of await readdir(join(dir, prefix), { withFileTypes: true })) {
		// Backslashes are legal in Git names on Linux but not in project paths.
		if (entry.name.startsWith(".") || entry.name.includes("\\")) {
			continue;
		}
		const path = prefix ? `${prefix}/${entry.name}` : entry.name;
		if (entry.isSymbolicLink()) {
			throw new ProjectGitContentError(`Symbolic links are not supported: ${path}`);
		}
		if (entry.isDirectory()) {
			files.push(...(await supportedFiles(dir, path)));
		} else if (entry.isFile() && getFileType(path)) {
			files.push(path);
		}
	}
	return files;
}

const STAT_CONCURRENCY = 32;

async function statSizes(dir: string, files: string[]): Promise<number[]> {
	const sizes: number[] = [];
	for (let offset = 0; offset < files.length; offset += STAT_CONCURRENCY) {
		const batch = files.slice(offset, offset + STAT_CONCURRENCY);
		const results = await Promise.all(
			batch.map(async (path) => (await stat(join(dir, path))).size),
		);
		sizes.push(...results);
	}
	return sizes;
}

/** Apply the project import limits, so a Git sync cannot fill the disk either. */
async function assertWithinLimits(
	dir: string,
	files: string[],
	intoProject: boolean,
): Promise<{ total: number; sizes: Map<string, number> }> {
	if (files.length > MAX_PROJECT_FILE_COUNT) {
		throw new ProjectGitContentError(
			`Git sync supports at most ${MAX_PROJECT_FILE_COUNT} files per project`,
		);
	}
	const folders = new Set<string>();
	for (const path of files) {
		for (let folder = dirname(path); folder !== "."; folder = dirname(folder)) {
			folders.add(folder);
		}
	}
	const fileSizes = await statSizes(dir, files);
	const sizes = new Map<string, number>();
	let total = 0;
	let documentsTotal = 0;
	for (let i = 0; i < files.length; i += 1) {
		const path = files[i]!;
		const size = fileSizes[i]!;
		sizes.set(path, size);
		if (size > MAX_PROJECT_FILE_BYTES) {
			throw new ProjectGitContentError(`File exceeds the size limit: ${path}`);
		}
		total += size;
		if (total > MAX_PROJECT_CONTENT_BYTES) {
			throw new ProjectGitContentError("Project files exceed the total size limit");
		}
		if (intoProject && isEditableExtension(path)) {
			if (size > MAX_GIT_DOCUMENT_BYTES) {
				throw new ProjectGitContentError(`Document exceeds the size limit: ${path}`);
			}
			documentsTotal += size;
			if (documentsTotal > MAX_GIT_DOCUMENTS_TOTAL_BYTES) {
				throw new ProjectGitContentError("Documents exceed the total size limit");
			}
			const statePath = documentStatePath(path);
			if (folders.has(statePath)) {
				throw new ProjectGitContentError(
					`A folder takes the place of collaboration state: ${statePath}`,
				);
			}
		}
	}
	return { total, sizes };
}

async function totalSize(
	dir: string,
	files: string[],
): Promise<{ total: number; sizes: Map<string, number> }> {
	const fileSizes = await statSizes(dir, files);
	const sizes = new Map<string, number>();
	let total = 0;
	for (let i = 0; i < files.length; i += 1) {
		const size = fileSizes[i]!;
		sizes.set(files[i]!, size);
		total += size;
	}
	return { total, sizes };
}

const COMPARE_CHUNK_BYTES = 64 * 1024;

async function filesHaveSameContent(leftPath: string, rightPath: string): Promise<boolean> {
	const [left, right] = await Promise.all([open(leftPath, "r"), open(rightPath, "r")]);
	try {
		const leftBuf = Buffer.allocUnsafe(COMPARE_CHUNK_BYTES);
		const rightBuf = Buffer.allocUnsafe(COMPARE_CHUNK_BYTES);
		while (true) {
			const [leftRead, rightRead] = await Promise.all([
				left.read(leftBuf, 0, COMPARE_CHUNK_BYTES, null),
				right.read(rightBuf, 0, COMPARE_CHUNK_BYTES, null),
			]);
			if (leftRead.bytesRead !== rightRead.bytesRead) {
				return false;
			}
			if (leftRead.bytesRead === 0) {
				return true;
			}
			if (leftBuf.compare(rightBuf, 0, rightRead.bytesRead, 0, leftRead.bytesRead) !== 0) {
				return false;
			}
		}
	} finally {
		await Promise.all([left.close(), right.close()]);
	}
}

async function removeEmptiedParents(root: string, path: string): Promise<void> {
	for (let parent = dirname(path); parent !== "."; parent = dirname(parent)) {
		try {
			await rmdir(join(root, parent));
		} catch (error) {
			if (error instanceof Error && "code" in error && error.code === "ENOTEMPTY") {
				return;
			}
			throw error;
		}
	}
}

/** Preserve a directory at this path when cleaning up an old file. */
async function removeFile(path: string): Promise<void> {
	const stats = await lstat(path).catch(() => null);
	if (stats?.isFile()) {
		await rm(path);
	}
}

async function emptiedBy(root: string, path: string, removed: Set<string>): Promise<boolean> {
	const entries = await readdir(join(root, path), { recursive: true, withFileTypes: true });
	const paths = (isDirectory: boolean) =>
		entries
			.filter((entry) => entry.isDirectory() === isDirectory)
			.map((entry) => relative(root, join(entry.parentPath, entry.name)));
	const files = paths(false);
	// Only the parents of removed files are pruned, so a folder without one below it stays.
	return (
		files.every((file) => removed.has(file)) &&
		[path, ...paths(true)].every((folder) => files.some((file) => file.startsWith(`${folder}/`)))
	);
}

async function assertNothingInTheWay(
	destination: string,
	files: Iterable<string>,
	removed: Set<string>,
): Promise<void> {
	const verifiedDirs = new Set<string>();
	for (const path of files) {
		const parts = path.split("/");
		for (let index = 1; index <= parts.length; index++) {
			const current = parts.slice(0, index).join("/");
			if (index < parts.length && verifiedDirs.has(current)) {
				continue;
			}
			const stats = await lstat(join(destination, current)).catch(() => null);
			if (!stats) {
				break;
			}
			const blocked =
				index < parts.length
					? !stats.isDirectory() && !removed.has(current)
					: stats.isDirectory() && !(await emptiedBy(destination, current, removed));
			if (blocked) {
				throw new ProjectGitContentError(`Cannot copy ${path}: ${current} is in the way`);
			}
			if (index < parts.length && stats.isDirectory()) {
				verifiedDirs.add(current);
			}
		}
	}
}

/**
 * Copy supported files and retain unrelated files. For pulls into the project, enforce the
 * collaboration size limits and remove saved collaboration state for deleted documents.
 */
export async function syncSupportedFiles(
	source: string,
	destination: string,
	{
		intoProject = false,
		checkStorage,
	}: {
		intoProject?: boolean;
		checkStorage?: (incomingBytes: number, replacedBytes: number) => Promise<void>;
	} = {},
): Promise<void> {
	await Promise.all([mkdir(source, { recursive: true }), mkdir(destination, { recursive: true })]);
	const [sourceFiles, destinationFiles] = await Promise.all([
		supportedFiles(source),
		supportedFiles(destination),
	]);
	const [{ total: incomingBytes, sizes: sourceSizes }, { total: replacedBytes, sizes: destSizes }] =
		await Promise.all([
			assertWithinLimits(source, sourceFiles, intoProject),
			totalSize(destination, destinationFiles),
		]);
	await checkStorage?.(incomingBytes, replacedBytes);
	const files = new Set(sourceFiles);
	const removedFiles = destinationFiles.filter((path) => !files.has(path));
	const removed = new Set(removedFiles);
	if (intoProject) {
		for (const path of removedFiles) {
			const statePath = documentStatePath(path);
			if ((await lstat(join(destination, statePath)).catch(() => null))?.isFile()) {
				removed.add(statePath);
			}
		}
	}
	await assertNothingInTheWay(destination, files, removed);
	for (const path of removedFiles) {
		await rm(join(destination, path));
		if (intoProject) {
			await removeFile(join(destination, documentStatePath(path)));
		}
		await removeEmptiedParents(destination, path);
	}
	const createdDirs = new Set<string>();
	for (const path of files) {
		const sourcePath = join(source, path);
		const destPath = join(destination, path);
		// Skip copying unchanged files so .git/index stat caches stay valid across syncs.
		if (
			destSizes.get(path) === sourceSizes.get(path) &&
			(await filesHaveSameContent(sourcePath, destPath))
		) {
			continue;
		}
		const targetDir = dirname(destPath);
		if (!createdDirs.has(targetDir)) {
			await mkdir(targetDir, { recursive: true });
			createdDirs.add(targetDir);
		}
		// Copy via a hidden temp file + rename so concurrent readers on the old inode never see truncation.
		const tempPath = join(targetDir, `.${randomUUID()}.tmp`);
		try {
			await copyFile(sourcePath, tempPath);
			await rename(tempPath, destPath);
		} catch (error) {
			await rm(tempPath, { force: true });
			throw error;
		}
	}
}
