import { getProjectById, getProjectsByOwnerId } from "../db/models/project.ts";
import { MAX_PROJECT_CONTENT_BYTES, MAX_PROJECT_FILE_COUNT } from "./content-limits.ts";
import { getProjectContentUsage } from "./storage.ts";

/** An operation would take a user past their storage quota; the message is safe to show. */
export class StorageQuotaError extends Error {}

function userStorageLimitBytes(): number {
	const megabytes = Number(process.env.MAX_USER_STORAGE_MB ?? 5120);
	return (Number.isFinite(megabytes) && megabytes > 0 ? megabytes : 5120) * 1024 * 1024;
}

/**
 * Usage is summed over every project a user owns, which walks the file system. Results are
 * cached briefly (in-flight scans are shared) so frequent checks, like one per collaborative
 * edit, cannot keep the disk busy. A cache lets a user overshoot by what they write in that time.
 */
const USAGE_CACHE_MS = 60_000;
const projectBytesCache = new Map<string, { bytes: Promise<number>; expires: number }>();

function projectBytes(projectId: string, fresh = false): Promise<number> {
	const now = Date.now();
	const cached = projectBytesCache.get(projectId);
	if (!fresh && cached && cached.expires > now) {
		return cached.bytes;
	}
	if (projectBytesCache.size > 10_000) {
		for (const [id, entry] of projectBytesCache) {
			if (entry.expires <= now) {
				projectBytesCache.delete(id);
			}
		}
	}
	const bytes = scanProjectBytes(projectId);
	projectBytesCache.set(projectId, { bytes, expires: now + USAGE_CACHE_MS });
	return bytes;
}

async function scanProjectBytes(projectId: string): Promise<number> {
	try {
		return (await getProjectContentUsage(projectId)).totalBytes;
	} catch (error) {
		projectBytesCache.delete(projectId);
		throw error;
	}
}

/** Call after anything that may shrink a project, so quota checks stop counting removed files. */
export function invalidateProjectStorageUsage(projectId: string): void {
	projectBytesCache.delete(projectId);
}

/** Bytes stored across every project a user owns. */
export async function getUserStorageUsage(userId: string): Promise<number> {
	let total = 0;
	for (const project of getProjectsByOwnerId(userId)) {
		total += await projectBytes(project.id);
	}
	return total;
}

/**
 * Per-project limits alone let anyone who can sign in fill the disk by creating projects, so
 * content written on a user's behalf also counts toward a quota across all projects they own.
 * Writes to a shared project count toward its owner.
 */
export async function getRemainingUserStorage(userId: string): Promise<number> {
	return Math.max(0, userStorageLimitBytes() - (await getUserStorageUsage(userId)));
}

export async function assertUserStorageAvailable(
	userId: string,
	additionalBytes: number,
	replacedBytes = 0,
): Promise<void> {
	// Writes that do not grow usage stay allowed, so users over the limit can still clean up.
	const growth = additionalBytes - replacedBytes;
	if (growth > 0 && (await getUserStorageUsage(userId)) + growth > userStorageLimitBytes()) {
		throw new StorageQuotaError("Storage limit reached. Delete files or projects to free space.");
	}
}

export async function assertProjectOwnerStorageAvailable(
	projectId: string,
	additionalBytes: number,
	replacedBytes = 0,
): Promise<void> {
	const ownerId = getProjectById(projectId)?.ownerId;
	if (ownerId) {
		await assertUserStorageAvailable(ownerId, additionalBytes, replacedBytes);
	}
}

/**
 * Checks happen before the write, so two writes checked at the same time could both pass. Run a
 * project owner's checks and the writes they allow one at a time.
 */
const ownerStorageQueues = new Map<string, Promise<void>>();

export function withProjectOwnerStorage<Result>(
	projectId: string,
	run: () => Promise<Result>,
): Promise<Result> {
	const ownerId = getProjectById(projectId)?.ownerId;
	return ownerId ? withUserStorage(ownerId, run) : run();
}

/** Like withProjectOwnerStorage, for writes that create a project the user will own. */
export async function withUserStorage<Result>(
	ownerId: string,
	run: () => Promise<Result>,
): Promise<Result> {
	const previous = ownerStorageQueues.get(ownerId);
	const { promise, resolve } = Promise.withResolvers<void>();
	ownerStorageQueues.set(ownerId, promise);
	try {
		await previous;
		return await run();
	} finally {
		resolve();
		if (ownerStorageQueues.get(ownerId) === promise) {
			ownerStorageQueues.delete(ownerId);
		}
	}
}

/**
 * Checks the project's file count and size limits and its owner's storage quota before writing
 * `bytes` to `fileId` (replacing any existing file there), then runs `write`. Use it from every
 * route that adds project content: uploads, file and folder creation, and the MCP tools.
 */
export function writeWithinProjectLimits<Result>(
	projectId: string,
	fileId: string,
	bytes: number,
	write: () => Promise<Result>,
): Promise<Result> {
	return withProjectOwnerStorage(projectId, async () => {
		await assertProjectWriteWithinLimits(projectId, fileId, bytes);
		try {
			return await write();
		} catch (error) {
			// The cached usage assumed the write would succeed.
			invalidateProjectStorageUsage(projectId);
			throw error;
		}
	});
}

async function assertProjectWriteWithinLimits(
	projectId: string,
	fileId: string,
	bytes: number,
): Promise<void> {
	const usage = await getProjectContentUsage(projectId);
	projectBytesCache.set(projectId, {
		bytes: Promise.resolve(usage.totalBytes),
		expires: Date.now() + USAGE_CACHE_MS,
	});
	const replacedBytes = usage.fileBytes.get(fileId) ?? 0;
	if (
		usage.fileCount + (usage.fileBytes.has(fileId) ? 0 : 1) > MAX_PROJECT_FILE_COUNT ||
		(bytes > replacedBytes && usage.totalBytes - replacedBytes + bytes > MAX_PROJECT_CONTENT_BYTES)
	) {
		throw new StorageQuotaError("Project storage limit reached");
	}
	await assertProjectOwnerStorageAvailable(projectId, bytes, replacedBytes);
	// Assume the write happens, so quota checks for the owner's other projects count it.
	projectBytesCache.set(projectId, {
		bytes: Promise.resolve(usage.totalBytes - replacedBytes + bytes),
		expires: Date.now() + USAGE_CACHE_MS,
	});
}

/**
 * Edits grow files in place (collaborative typing, MCP edits, search and replace), each bounded
 * by the document size limit. Rather than measuring every edit, refuse growth once the project
 * or its owner is already at the limit, using cached usage.
 */
export async function assertProjectStorageAvailable(projectId: string): Promise<void> {
	const project = getProjectById(projectId);
	if (!project) {
		return;
	}
	if (
		(await projectBytes(projectId)) >= MAX_PROJECT_CONTENT_BYTES ||
		(await getUserStorageUsage(project.ownerId)) >= userStorageLimitBytes()
	) {
		throw new StorageQuotaError("Storage limit reached. Delete files or projects to free space.");
	}
}
