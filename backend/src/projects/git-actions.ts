import {
	broadcastFilesChanged,
	broadcastGitSyncFinished,
	flushAndCloseProjectDocuments,
} from "../collab/project-events.ts";
import { getProjectById } from "../db/models/project.ts";
import { getUserById } from "../db/models/user.ts";
import { auditLog, urlWithoutCredentials } from "../helpers/audit-log.ts";
import { getProjectAuthorization } from "./access-policy.ts";
import { ProjectGitNetworkError } from "./git-http.ts";
import {
	ProjectGitConflictError,
	type ProjectGitConflict,
	type ProjectGitResolution,
} from "./git-merge.ts";
import { beginGitOperation } from "./git-operation-limit.ts";
import {
	getProjectGitConfig,
	isProjectGitConfigured,
	prepareProjectGitConfig,
	ProjectGitContentError,
	ProjectGitNotConfiguredError,
	ProjectGitProcessError,
	ProjectGitRejectedError,
	ProjectGitRemoteError,
	ProjectGitTransportError,
	pullProjectFromGit,
	pushProjectToGit,
	removeProjectGitRepository,
	resolveProjectGitSettings,
	type ProjectGitSettings,
} from "./git-sync.ts";
import { defaultGitCommitMessage } from "./git-tasks.ts";
import { beginProjectRepositoryOperation, beginProjectSync } from "./project-operations.ts";

class ProjectDeletedError extends Error {}
/** The user may not change the project, or lost write access while the sync waited. */
class ProjectGitAccessError extends Error {}
class ProjectGitBusyError extends Error {}
class ProjectGitServerBusyError extends Error {}

export type ProjectGitAction =
	| { type: "pull"; resolutions?: Record<string, ProjectGitResolution>; message?: string }
	| { type: "push"; message?: string };

export type ProjectGitFailure =
	| {
			kind:
				| "deleted"
				| "forbidden"
				| "busy"
				| "server-busy"
				| "invalid"
				| "not-configured"
				| "rejected"
				| "transport";
			message: string;
	  }
	| { kind: "conflict"; message: string; conflicts: ProjectGitConflict[] };

/** Classifies Git errors whose messages are safe to show; returns null for unexpected errors. */
export function classifyGitError(error: unknown): ProjectGitFailure | null {
	if (error instanceof ProjectDeletedError) {
		return { kind: "deleted", message: error.message };
	}
	if (error instanceof ProjectGitAccessError) {
		return { kind: "forbidden", message: error.message };
	}
	if (error instanceof ProjectGitBusyError) {
		return { kind: "busy", message: error.message };
	}
	if (error instanceof ProjectGitServerBusyError) {
		return { kind: "server-busy", message: error.message };
	}
	if (error instanceof ProjectGitConflictError) {
		return { kind: "conflict", message: error.message, conflicts: error.conflicts };
	}
	if (error instanceof ProjectGitNotConfiguredError) {
		return { kind: "not-configured", message: error.message };
	}
	if (error instanceof ProjectGitRejectedError) {
		return { kind: "rejected", message: error.message };
	}
	if (error instanceof ProjectGitTransportError) {
		return { kind: "transport", message: error.message };
	}
	if (
		error instanceof ProjectGitRemoteError ||
		error instanceof ProjectGitNetworkError ||
		error instanceof ProjectGitContentError ||
		(error instanceof ProjectGitProcessError && error.exceededLimit)
	) {
		return { kind: "invalid", message: error.message };
	}
	return null;
}

/** Deleting a project holds its Git lock, so a deletion has finished if the project is gone now. */
function requireExistingProject(projectId: string) {
	const project = getProjectById(projectId);
	if (!project) {
		throw new ProjectDeletedError("Project not found");
	}
	return project;
}

/** isomorphic-git writes `name <email>` into the commit header unescaped; names are user input. */
export function gitAuthor(name: string, email: string): { name: string; email: string } {
	const clean = (value: string) =>
		value
			// oxlint-disable-next-line no-control-regex -- control characters are what this strips.
			.replace(/[\u0000-\u001f\u007f<>]/g, " ")
			.replace(/\s+/g, " ")
			.trim();
	const safeEmail = clean(email).replace(/\s/g, "");
	return { name: clean(name) || safeEmail || "Marp Collab", email: safeEmail };
}

function assertWriteAccess(projectId: string, userId: string): void {
	if (!getProjectAuthorization(projectId, userId, "write").allowed) {
		throw new ProjectGitAccessError("You do not have write access to this project");
	}
}

async function withGitOperation<T>(userId: string, run: () => Promise<T>): Promise<T> {
	const release = beginGitOperation(userId);
	if (!release) {
		throw new ProjectGitServerBusyError("Too many Git syncs are running. Try again shortly.");
	}
	try {
		return await run();
	} finally {
		release();
	}
}

async function withProjectRepository<T>(projectId: string, run: () => Promise<T>): Promise<T> {
	const release = beginProjectRepositoryOperation(projectId);
	if (!release) {
		throw new ProjectGitBusyError("This project is already syncing");
	}
	try {
		requireExistingProject(projectId);
		return await run();
	} finally {
		release();
	}
}

export function configureProjectGit(settings: ProjectGitSettings, userId: string) {
	return withGitOperation(userId, async () => {
		const resolved = await withProjectRepository(settings.projectId, () =>
			resolveProjectGitSettings(settings),
		);
		const save = await prepareProjectGitConfig(resolved);
		return withProjectRepository(settings.projectId, async () => {
			const current = await resolveProjectGitSettings(settings);
			if (
				current.credentials.username !== resolved.credentials.username ||
				current.credentials.token !== resolved.credentials.token
			) {
				throw new ProjectGitBusyError(
					"Git credentials changed while checking the repository. Try again.",
				);
			}
			const { configured } = await getProjectGitConfig(settings.projectId);
			const saved = await save();
			auditLog({
				event: configured ? "project.git.updated" : "project.git.connected",
				outcome: "success",
				actorUserId: userId,
				targetType: "project",
				targetId: settings.projectId,
				detail: {
					remote: urlWithoutCredentials(settings.remoteUrl),
					branch: settings.branch,
					hasCredentials: saved.hasCredentials,
				},
			});
			return saved;
		});
	});
}

export function disconnectProjectGit(projectId: string, userId: string) {
	return withProjectRepository(projectId, async () => {
		// Reading the settings would fail for a damaged repository, which must stay removable.
		const configured = await isProjectGitConfigured(projectId);
		await removeProjectGitRepository(projectId);
		if (configured) {
			auditLog({
				event: "project.git.disconnected",
				outcome: "success",
				actorUserId: userId,
				targetType: "project",
				targetId: projectId,
			});
		}
		return getProjectGitConfig(projectId);
	});
}

/** Holds the project's sync lock, which makes editors wait and reconnect once it is released. */
async function withProjectSyncLock<T>(projectId: string, run: () => Promise<T>): Promise<T> {
	const sync = beginProjectSync(projectId);
	if (!sync) {
		throw new ProjectGitBusyError("This project is already syncing");
	}
	try {
		requireExistingProject(projectId);
		await sync.writesDrained;
		return await run();
	} finally {
		sync.release();
		broadcastFilesChanged(projectId);
		broadcastGitSyncFinished(projectId);
	}
}

async function assertGitConfigured(projectId: string): Promise<void> {
	if (!(await isProjectGitConfigured(projectId))) {
		throw new ProjectGitNotConfiguredError("Git sync is not configured");
	}
}

export async function syncProjectWithGit(
	projectId: string,
	userId: string,
	action: ProjectGitAction,
) {
	assertWriteAccess(projectId, userId);
	const user = getUserById(userId);
	if (!user) {
		throw new ProjectGitAccessError("You do not have write access to this project");
	}
	// Syncing makes every editor reconnect, so do not start one that cannot succeed.
	await assertGitConfigured(projectId);
	const author = gitAuthor(user.name || user.email, user.email);
	return withGitOperation(userId, () =>
		withProjectSyncLock(projectId, async () => {
			// Access or settings may have changed while earlier writes finished; check again before
			// closing everyone's documents.
			assertWriteAccess(projectId, userId);
			await assertGitConfigured(projectId);
			const project = requireExistingProject(projectId);
			const message = action.message ?? defaultGitCommitMessage(project.name);
			await flushAndCloseProjectDocuments(projectId);
			return action.type === "pull"
				? pullProjectFromGit({
						projectId,
						author,
						resolutions: action.resolutions,
						message,
					})
				: pushProjectToGit({ projectId, author, message });
		}),
	);
}
