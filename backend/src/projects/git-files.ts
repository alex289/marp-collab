import { copyFile, lstat, mkdir, readdir, rm, rmdir, stat } from "node:fs/promises";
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
		// Backslashes are legal in Git names on Linux but not in project paths; skip such entries
		// rather than failing the whole sync.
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

/** Apply the project import limits, so a Git sync cannot fill the disk either. */
async function assertWithinLimits(
	dir: string,
	files: string[],
	intoProject: boolean,
): Promise<number> {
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
	let total = 0;
	let documentsTotal = 0;
	for (const path of files) {
		const { size } = await stat(join(dir, path));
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
	return total;
}

async function totalSize(dir: string, files: string[]): Promise<number> {
	let total = 0;
	for (const path of files) {
		total += (await stat(join(dir, path))).size;
	}
	return total;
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
	for (const path of files) {
		const parts = path.split("/");
		for (let index = 1; index <= parts.length; index++) {
			const current = parts.slice(0, index).join("/");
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
		/** Called with the bytes to copy and the bytes of supported files they replace. */
		checkStorage?: (incomingBytes: number, replacedBytes: number) => Promise<void>;
	} = {},
): Promise<void> {
	await mkdir(source, { recursive: true });
	await mkdir(destination, { recursive: true });
	const sourceFiles = await supportedFiles(source);
	const incomingBytes = await assertWithinLimits(source, sourceFiles, intoProject);
	const destinationFiles = await supportedFiles(destination);
	await checkStorage?.(incomingBytes, await totalSize(destination, destinationFiles));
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
	for (const path of files) {
		await mkdir(dirname(join(destination, path)), { recursive: true });
		await copyFile(join(source, path), join(destination, path));
	}
}
