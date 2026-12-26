import { closeProjectCollaboratorConnections } from "../collab/connections.ts";
import {
	addCollaborator,
	getCollaborator,
	getCollaboratorsByProjectId,
	removeCollaborator,
	updateCollaborator,
	type ProjectCollaborator,
} from "../db/models/project-collaborator.ts";
import { getUserByEmail } from "../db/models/user.ts";
import { auditLog, type AuditEventName } from "../helpers/audit-log.ts";

type MembershipFailure = "user-not-found" | "already-collaborator" | "collaborator-not-found";

type MembershipResult = { ok: true } | { ok: false; reason: MembershipFailure };

type ProjectMembershipInput = {
	projectId: string;
};

type ProjectMembershipChange = ProjectMembershipInput & {
	actorUserId: string;
};

type AddProjectCollaboratorInput = ProjectMembershipChange & {
	email: string;
	readOnly: boolean;
};

type UpdateProjectCollaboratorInput = ProjectMembershipChange & {
	userId: string;
	readOnly: boolean;
};

type RemoveProjectCollaboratorInput = ProjectMembershipChange & {
	userId: string;
};

function auditMembership(
	event: Extract<AuditEventName, `project.collaborator.${string}`>,
	{ projectId, actorUserId }: ProjectMembershipChange,
	detail: { collaboratorUserId: string; readOnly?: boolean },
): void {
	auditLog({
		event,
		outcome: "success",
		actorUserId,
		targetType: "project",
		targetId: projectId,
		detail,
	});
}

export function listProjectCollaborators(projectId: string): ProjectCollaborator[] {
	return getCollaboratorsByProjectId(projectId);
}

export function addProjectCollaborator(input: AddProjectCollaboratorInput): MembershipResult {
	// User enumeration risk accepted: private OIDC-only deployment where all users
	// are known within the organisation.
	const user = getUserByEmail(input.email);
	if (!user) {
		return { ok: false, reason: "user-not-found" };
	}
	if (getCollaborator(input.projectId, user.userId)) {
		return { ok: false, reason: "already-collaborator" };
	}

	addCollaborator(input.projectId, user.userId, input.readOnly);
	auditMembership("project.collaborator.added", input, {
		collaboratorUserId: user.userId,
		readOnly: input.readOnly,
	});
	return { ok: true };
}

export function updateProjectCollaborator(input: UpdateProjectCollaboratorInput): MembershipResult {
	const collaborator = getCollaborator(input.projectId, input.userId);
	if (!collaborator) {
		return { ok: false, reason: "collaborator-not-found" };
	}

	updateCollaborator(input.projectId, input.userId, input.readOnly);
	if (collaborator.readOnly !== input.readOnly) {
		auditMembership("project.collaborator.updated", input, {
			collaboratorUserId: input.userId,
			readOnly: input.readOnly,
		});
		closeProjectCollaboratorConnections(input.projectId, input.userId);
	}
	return { ok: true };
}

export function removeProjectCollaborator(input: RemoveProjectCollaboratorInput): MembershipResult {
	const removed = removeCollaborator(input.projectId, input.userId);
	if (removed.changes > 0) {
		auditMembership("project.collaborator.removed", input, { collaboratorUserId: input.userId });
	}
	closeProjectCollaboratorConnections(input.projectId, input.userId);
	return { ok: true };
}
