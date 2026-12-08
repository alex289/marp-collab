import { deepEqual } from "node:assert/strict";
import { describe, test } from "node:test";
import {
	stepGitSyncNotification,
	type GitSyncNotificationInput,
	type GitSyncNotificationState,
	type GitSyncToastAction,
} from "./git-sync-notification.ts";

function runSequence(
	steps: GitSyncNotificationInput[],
	initial: GitSyncNotificationState = "idle",
): { state: GitSyncNotificationState; toasts: GitSyncToastAction[] } {
	let state = initial;
	const toasts: GitSyncToastAction[] = [];
	for (const input of steps) {
		const next = stepGitSyncNotification(state, input);
		state = next.state;
		if (next.toast !== null) {
			toasts.push(next.toast);
		}
	}
	return { state, toasts };
}

describe("Git sync notification state", () => {
	test("suppresses syncing and reconnected toasts for a Git action started in this tab", () => {
		const result = runSequence([
			{ localSyncActive: true, status: "connected", hasDocument: true },
			{ localSyncActive: true, status: "disconnected", hasDocument: true },
			{ localSyncActive: true, status: "syncing", hasDocument: true },
			// HTTP response arrives (e.g. rejected push error toast) before collab reconnects.
			{ localSyncActive: false, status: "syncing", hasDocument: true },
			{ localSyncActive: false, status: "connecting", hasDocument: true },
			{ localSyncActive: false, status: "connected", hasDocument: true },
		]);

		deepEqual(result, { state: "idle", toasts: [] });
	});

	test("suppresses a late syncing status that arrives right after the local HTTP request ends", () => {
		const result = runSequence([
			{ localSyncActive: true, status: "connected", hasDocument: true },
			{ localSyncActive: true, status: "disconnected", hasDocument: true },
			{ localSyncActive: false, status: "disconnected", hasDocument: true },
			{ localSyncActive: false, status: "syncing", hasDocument: true },
			{ localSyncActive: false, status: "connecting", hasDocument: true },
			{ localSyncActive: false, status: "connected", hasDocument: true },
		]);

		deepEqual(result, { state: "idle", toasts: [] });
	});

	test("returns to idle when collab reconnects before the local HTTP response arrives", () => {
		const result = runSequence([
			{ localSyncActive: true, status: "connected", hasDocument: true },
			{ localSyncActive: true, status: "syncing", hasDocument: true },
			{ localSyncActive: true, status: "connected", hasDocument: true },
			{ localSyncActive: false, status: "connected", hasDocument: true },
		]);

		deepEqual(result, { state: "idle", toasts: [] });
	});

	test("shows syncing and reconnected toasts for an externally triggered Git sync", () => {
		const result = runSequence([
			{ localSyncActive: false, status: "connected", hasDocument: true },
			{ localSyncActive: false, status: "syncing", hasDocument: true },
			{ localSyncActive: false, status: "syncing", hasDocument: true },
			{ localSyncActive: false, status: "connecting", hasDocument: true },
			{ localSyncActive: false, status: "connected", hasDocument: true },
		]);

		deepEqual(result, { state: "idle", toasts: ["syncing", "reconnected"] });
	});

	test("shows external sync toasts normally after a fast local sync that never entered syncing", () => {
		const result = runSequence([
			{ localSyncActive: true, status: "connected", hasDocument: true },
			{ localSyncActive: true, status: "disconnected", hasDocument: true },
			{ localSyncActive: false, status: "disconnected", hasDocument: true },
			{ localSyncActive: false, status: "connecting", hasDocument: true },
			{ localSyncActive: false, status: "connected", hasDocument: true },
			{ localSyncActive: false, status: "syncing", hasDocument: true },
			{ localSyncActive: false, status: "connected", hasDocument: true },
		]);

		deepEqual(result, { state: "idle", toasts: ["syncing", "reconnected"] });
	});

	test("keeps tracking an in-progress external sync if the user clicks sync locally", () => {
		const result = runSequence([
			{ localSyncActive: false, status: "syncing", hasDocument: true },
			{ localSyncActive: true, status: "syncing", hasDocument: true },
			{ localSyncActive: false, status: "syncing", hasDocument: true },
			{ localSyncActive: false, status: "connected", hasDocument: true },
		]);

		deepEqual(result, { state: "idle", toasts: ["syncing", "reconnected"] });
	});

	test("resets local suppression when no collaborative document is open", () => {
		const result = runSequence([
			{ localSyncActive: true, status: "disconnected", hasDocument: false },
			{ localSyncActive: false, status: "disconnected", hasDocument: false },
			{ localSyncActive: false, status: "syncing", hasDocument: true },
			{ localSyncActive: false, status: "connected", hasDocument: true },
		]);

		deepEqual(result, { state: "idle", toasts: ["syncing", "reconnected"] });
	});

	test("dismisses an external syncing toast when switching away from a collaborative document", () => {
		const result = runSequence([
			{ localSyncActive: false, status: "syncing", hasDocument: true },
			{ localSyncActive: false, status: "disconnected", hasDocument: false },
		]);

		deepEqual(result, { state: "idle", toasts: ["syncing", "dismiss"] });
	});

	test("handles starting a second local Git action before the first reconnect completes", () => {
		const result = runSequence([
			{ localSyncActive: true, status: "connected", hasDocument: true },
			{ localSyncActive: true, status: "syncing", hasDocument: true },
			{ localSyncActive: false, status: "syncing", hasDocument: true },
			{ localSyncActive: true, status: "connecting", hasDocument: true },
			{ localSyncActive: false, status: "syncing", hasDocument: true },
			{ localSyncActive: false, status: "connected", hasDocument: true },
		]);

		deepEqual(result, { state: "idle", toasts: [] });
	});
});
