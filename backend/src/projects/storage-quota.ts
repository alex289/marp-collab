import { getProjectIdsByOwnerId, getProjectOwnerId } from "../db/models/project.ts";
import { MAX_PROJECT_CONTENT_BYTES, MAX_PROJECT_FILE_COUNT } from "./content-limits.ts";
import { getProjectContentUsage } from "./storage.ts";

/** An operation would take a user past their storage quota; the message is safe to show. */
export class StorageQuotaError extends Error {}

export function userStorageLimitBytes(): number {
	const megabytes = Number(process.env.MAX_USER_STORAGE_MB ?? 5120);
	return (Number.isFinite(megabytes) && megabytes > 0 ? megabytes : 5120) * 1024 * 1024;
}

// Scans walk the file system and checks can run per collaborative edit, so results are cached.
// A user can overshoot the quota by what they write while a result is cached.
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

const PROJECT_SCAN_CONCURRENCY = 8;

export async function getProjectStorageUsage(projectIds: string[]): Promise<Map<string, number>> {
	const usage = new Map<string, number>();
	for (let offset = 0; offset < projectIds.length; offset += PROJECT_SCAN_CONCURRENCY) {
		const batch = projectIds.slice(offset, offset + PROJECT_SCAN_CONCURRENCY);
		const sizes = await Promise.all(batch.map((id) => projectBytes(id)));
		batch.forEach((id, index) => usage.set(id, sizes[index]));
	}
	return usage;
}

export async function getUserStorageUsage(userId: string): Promise<number> {
	const usage = await getProjectStorageUsage(getProjectIdsByOwnerId(userId));
	let total = 0;
	for (const size of usage.values()) {
		total += size;
	}
	return total;
}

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
	const ownerId = getProjectOwnerId(projectId);
	if (ownerId) {
		await assertUserStorageAvailable(ownerId, additionalBytes, replacedBytes);
	}
}

// Serializes an owner's quota checks with their writes, or two racing writes could both pass.
const ownerStorageQueues = new Map<string, Promise<void>>();

export function withProjectOwnerStorage<Result>(
	projectId: string,
	run: () => Promise<Result>,
): Promise<Result> {
	const ownerId = getProjectOwnerId(projectId);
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
 * Checks project limits and the owner's quota for writing `bytes` to `fileId`, then runs `write`.
 * Every path that adds project content must go through this.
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
 * For in-place edits, which the document size limit already bounds: refuses only once the project
 * or its owner is at the limit, using cached usage.
 */
export async function assertProjectStorageAvailable(projectId: string): Promise<void> {
	const ownerId = getProjectOwnerId(projectId);
	if (!ownerId) {
		return;
	}
	if (
		(await projectBytes(projectId)) >= MAX_PROJECT_CONTENT_BYTES ||
		(await getUserStorageUsage(ownerId)) >= userStorageLimitBytes()
	) {
		throw new StorageQuotaError("Storage limit reached. Delete files or projects to free space.");
	}
}
