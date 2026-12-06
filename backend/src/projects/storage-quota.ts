import { getProjectById, getProjectsByOwnerId } from "../db/models/project.ts";
import { MAX_PROJECT_CONTENT_BYTES, MAX_PROJECT_FILE_COUNT } from "./content-limits.ts";
import { getProjectContentUsage } from "./storage.ts";

/** An operation would take a user past their storage quota; the message is safe to show. */
export class StorageQuotaError extends Error {}

function userStorageLimitBytes(): number {
	const megabytes = Number(process.env.MAX_USER_STORAGE_MB ?? 5120);
	return (Number.isFinite(megabytes) && megabytes > 0 ? megabytes : 5120) * 1024 * 1024;
}

/** Bytes stored across every project a user owns. */
export async function getUserStorageUsage(userId: string): Promise<number> {
	let total = 0;
	for (const project of getProjectsByOwnerId(userId)) {
		total += (await getProjectContentUsage(project.id)).totalBytes;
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
	const usage = await getUserStorageUsage(userId);
	if (usage - replacedBytes + additionalBytes > userStorageLimitBytes()) {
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
 * Checks the project's file count and size limits and its owner's storage quota before writing
 * `bytes` to `fileId` (replacing any existing file there). Call it from every route that adds
 * project content: uploads, file and folder creation, and the MCP tools.
 */
export async function assertProjectWriteWithinLimits(
	projectId: string,
	fileId: string,
	bytes: number,
): Promise<void> {
	const usage = await getProjectContentUsage(projectId);
	const replacedBytes = usage.fileBytes.get(fileId);
	if (
		usage.fileCount + (replacedBytes === undefined ? 1 : 0) > MAX_PROJECT_FILE_COUNT ||
		usage.totalBytes - (replacedBytes ?? 0) + bytes > MAX_PROJECT_CONTENT_BYTES
	) {
		throw new StorageQuotaError("Project storage limit reached");
	}
	await assertProjectOwnerStorageAvailable(projectId, bytes, replacedBytes ?? 0);
}
