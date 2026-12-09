export type CollabStatus = "connecting" | "connected" | "disconnected" | "syncing";

export type GitSyncNotificationState =
	| "idle"
	| "remote-syncing"
	| "local-active"
	| "local-reconnecting";

export type GitSyncToastAction = "syncing" | "reconnected" | "dismiss" | null;

export type GitSyncNotificationInput = {
	localSyncActive: boolean;
	status: CollabStatus;
	hasDocument: boolean;
};

export const GIT_SYNC_TOAST_ID = "git-sync-status";

/**
 * Coordinates editor reconnection toasts with Git actions started in the current tab.
 * Local pull/push actions show their own result or error toast, so generic sync
 * disconnect/reconnect toasts stay suppressed until the editor reconnects.
 */
export function stepGitSyncNotification(
	current: GitSyncNotificationState,
	{ localSyncActive, status, hasDocument }: GitSyncNotificationInput,
): { state: GitSyncNotificationState; toast: GitSyncToastAction } {
	if (current === "remote-syncing") {
		if (!hasDocument) {
			return { state: localSyncActive ? "local-active" : "idle", toast: "dismiss" };
		}
		if (status === "connected") {
			return { state: localSyncActive ? "local-active" : "idle", toast: "reconnected" };
		}
		return { state: "remote-syncing", toast: null };
	}

	if (localSyncActive) {
		return { state: "local-active", toast: null };
	}

	if (current === "local-active" || current === "local-reconnecting") {
		if (!hasDocument || status === "connected") {
			return { state: "idle", toast: null };
		}
		return { state: "local-reconnecting", toast: null };
	}

	if (hasDocument && status === "syncing") {
		return { state: "remote-syncing", toast: "syncing" };
	}

	return { state: "idle", toast: null };
}
