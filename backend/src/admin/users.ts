import { closeUserConnections } from "../collab/connections.ts";
import { closeProjectDocuments } from "../collab/project-events.ts";
import { db } from "../db/db.ts";
import { getProjectIdsByOwnerId, getProjectSummaries } from "../db/models/project.ts";
import {
	deleteUser,
	getAdminIds,
	getUserAccounts,
	getUserRole,
	setUserRole,
	type UserRole,
} from "../db/models/user.ts";
import { logger } from "../helpers/logger.ts";
import {
	beginProjectRepositoryOperation,
	withProjectContentMutation,
} from "../projects/project-operations.ts";
import {
	getProjectStorageUsage,
	invalidateProjectStorageUsage,
	userStorageLimitBytes,
} from "../projects/storage-quota.ts";
import { deleteProjectDirectory } from "../projects/storage.ts";

type UserChangeFailure = "self" | "last-admin" | "not-found" | "deleting" | "project-busy";
type UserChangeResult = { ok: true } | { ok: false; reason: UserChangeFailure };

const usersBeingDeleted = new Set<string>();

export function isUserBeingDeleted(userId: string): boolean {
	return usersBeingDeleted.has(userId);
}

export async function listUsersWithUsage() {
	const projects = getProjectSummaries();
	const users = getUserAccounts();
	const usage = await getProjectStorageUsage(projects.map((project) => project.id));
	const totals = new Map(users.map(({ id }) => [id, { projectCount: 0, storageUsedBytes: 0 }]));
	for (const { id, ownerId } of projects) {
		const total = totals.get(ownerId);
		if (total) {
			total.projectCount += 1;
			total.storageUsedBytes += usage.get(id) ?? 0;
		}
	}
	const storageLimitBytes = userStorageLimitBytes();
	return users.map((user) => ({ ...user, ...totals.get(user.id)!, storageLimitBytes }));
}

/** Admins whose deletion is still running do not count, or the instance could lose its last one. */
function isLastAdmin(userId: string): boolean {
	return (
		getUserRole(userId) === "admin" &&
		!getAdminIds().some((id) => id !== userId && !usersBeingDeleted.has(id))
	);
}

const changeRole = db.transaction(
	(actorId: string, userId: string, role: UserRole): UserChangeResult => {
		if (role !== "admin" && actorId === userId) {
			return { ok: false, reason: "self" };
		}
		if (!getUserRole(userId)) {
			return { ok: false, reason: "not-found" };
		}
		if (usersBeingDeleted.has(userId)) {
			return { ok: false, reason: "deleting" };
		}
		if (role !== "admin" && isLastAdmin(userId)) {
			return { ok: false, reason: "last-admin" };
		}
		setUserRole(userId, role);
		return { ok: true };
	},
);

export function changeUserRole(actorId: string, userId: string, role: UserRole): UserChangeResult {
	return changeRole.immediate(actorId, userId, role);
}

/**
 * Files go before the user's rows, so a failure leaves projects that can be deleted again instead
 * of files nothing refers to.
 */
export async function deleteUserWithProjects(
	actorId: string,
	userId: string,
): Promise<UserChangeResult> {
	if (actorId === userId) {
		return { ok: false, reason: "self" };
	}
	if (!getUserRole(userId)) {
		return { ok: false, reason: "not-found" };
	}
	if (usersBeingDeleted.has(userId)) {
		return { ok: false, reason: "deleting" };
	}
	if (isLastAdmin(userId)) {
		return { ok: false, reason: "last-admin" };
	}

	usersBeingDeleted.add(userId);
	const locks = new Map<string, () => void>();
	try {
		// The user can still create projects while files are deleted, so repeat until none are left.
		for (;;) {
			const projectIds = getProjectIdsByOwnerId(userId).filter((id) => !locks.has(id));
			if (projectIds.length === 0) {
				// Must follow the check without an await in between, or a new project could slip through.
				deleteUser(userId);
				break;
			}
			for (const projectId of projectIds) {
				const release = beginProjectRepositoryOperation(projectId);
				if (!release) {
					return { ok: false, reason: "project-busy" };
				}
				locks.set(projectId, release);
			}
			closeCollaboration(userId, projectIds);
			await deleteProjectFiles(projectIds);
		}

		const deletedProjectIds = [...locks.keys()];
		// Clients reconnect on their own, which succeeds until the rows are gone.
		closeCollaboration(userId, deletedProjectIds);
		try {
			// Uploads and saves admitted before the rows were gone may have recreated files.
			await deleteProjectFiles(deletedProjectIds);
		} catch (error) {
			logger.error({ err: error, userId }, "Could not remove leftover files of a deleted user");
		}
		return { ok: true };
	} finally {
		for (const release of locks.values()) {
			release();
		}
		usersBeingDeleted.delete(userId);
	}
}

function closeCollaboration(userId: string, projectIds: string[]): void {
	closeUserConnections(userId);
	for (const projectId of projectIds) {
		closeProjectDocuments(projectId);
	}
}

async function deleteProjectFiles(projectIds: string[]): Promise<void> {
	for (const projectId of projectIds) {
		await withProjectContentMutation(projectId, () => deleteProjectDirectory(projectId));
		invalidateProjectStorageUsage(projectId);
	}
}
