import { closeProjectCollaboratorConnections } from "../collab/connections.ts";
import { db } from "../db/db.ts";
import {
	addCollaborator,
	getCollaborator,
	removeCollaborator,
} from "../db/models/project-collaborator.ts";
import { getProjectOwnerId, getProjectSummaries, setProjectOwner } from "../db/models/project.ts";
import { getUserRole } from "../db/models/user.ts";
import { beginProjectRepositoryOperation } from "../projects/project-operations.ts";
import {
	getProjectStorageUsage,
	invalidateProjectStorageUsage,
} from "../projects/storage-quota.ts";
import { isUserBeingDeleted } from "./users.ts";

type TransferInput = {
	projectId: string;
	newOwnerId: string;
	keepPreviousOwnerAsCollaborator: boolean;
};

type TransferFailure = "project-not-found" | "owner-not-found" | "same-owner" | "project-busy";

export async function listProjectsWithUsage() {
	const projects = getProjectSummaries();
	const usage = await getProjectStorageUsage(projects.map((project) => project.id));
	return projects.map((project) => ({ ...project, storageBytes: usage.get(project.id) ?? 0 }));
}

const changeOwner = db.transaction(
	({ projectId, newOwnerId, keepPreviousOwnerAsCollaborator }: TransferInput) => {
		const previousOwnerId = getProjectOwnerId(projectId);
		if (!previousOwnerId) {
			return { ok: false, reason: "project-not-found" } as const;
		}
		if (!getUserRole(newOwnerId) || isUserBeingDeleted(newOwnerId)) {
			return { ok: false, reason: "owner-not-found" } as const;
		}
		if (previousOwnerId === newOwnerId) {
			return { ok: false, reason: "same-owner" } as const;
		}

		const newOwnerWasReadOnly = getCollaborator(projectId, newOwnerId)?.readOnly ?? false;
		setProjectOwner(projectId, newOwnerId);
		removeCollaborator(projectId, newOwnerId);
		// Owners can add themselves as collaborators; that entry would keep their access.
		removeCollaborator(projectId, previousOwnerId);
		if (keepPreviousOwnerAsCollaborator) {
			addCollaborator(projectId, previousOwnerId, false);
		}
		return { ok: true, previousOwnerId, newOwnerWasReadOnly } as const;
	},
);

export function transferProjectOwnership(
	input: TransferInput,
): { ok: true } | { ok: false; reason: TransferFailure } {
	const { projectId, newOwnerId, keepPreviousOwnerAsCollaborator } = input;
	const release = beginProjectRepositoryOperation(projectId);
	if (!release) {
		return { ok: false, reason: "project-busy" };
	}
	try {
		const result = changeOwner.immediate(input);
		if (!result.ok) {
			return result;
		}
		invalidateProjectStorageUsage(projectId);
		if (!keepPreviousOwnerAsCollaborator) {
			closeProjectCollaboratorConnections(projectId, result.previousOwnerId);
		}
		if (result.newOwnerWasReadOnly) {
			// Open connections keep the access they were set up with.
			closeProjectCollaboratorConnections(projectId, newOwnerId);
		}
		return { ok: true };
	} finally {
		release();
	}
}
