import { getProjectWithCollaboratorRole, type Project } from "../db/models/project.ts";

export type ProjectAccess = {
	isOwner: boolean;
	readOnly: boolean;
};

type ProjectPermission = "read" | "write" | "manage";

type ProjectAuthorization =
	| { allowed: true; access: ProjectAccess }
	| { allowed: false; reason: "no-access" | "read-only" | "not-owner" };

export function getProjectWithAccess(
	projectId: string,
	userId: string,
): { project: Project; access: ProjectAccess } | undefined {
	const result = getProjectWithCollaboratorRole(projectId, userId);
	if (!result) {
		return undefined;
	}

	if (result.project.ownerId === userId) {
		return { project: result.project, access: { isOwner: true, readOnly: false } };
	}

	if (result.collaboratorReadOnly === null) {
		return undefined;
	}

	return {
		project: result.project,
		access: { isOwner: false, readOnly: result.collaboratorReadOnly },
	};
}

export function getProjectAccess(projectId: string, userId: string): ProjectAccess | undefined {
	return getProjectWithAccess(projectId, userId)?.access;
}

export function getProjectAuthorization(
	projectId: string,
	userId: string,
	permission: ProjectPermission,
): ProjectAuthorization {
	const access = getProjectAccess(projectId, userId);
	if (!access) {
		return { allowed: false, reason: "no-access" };
	}

	if (permission === "manage" && !access.isOwner) {
		return { allowed: false, reason: "not-owner" };
	}

	if (permission === "write" && access.readOnly) {
		return { allowed: false, reason: "read-only" };
	}

	return { allowed: true, access };
}
