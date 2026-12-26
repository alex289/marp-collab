import { useCallback } from "react";
import type { Awareness } from "y-protocols/awareness.js";
import { useAwarenessSnapshot } from "@/hooks/use-awareness-snapshot";
import { getProjectFilePresenceById, type ProjectFilePresenceById } from "./project-file-presence";

const noPresence: ProjectFilePresenceById = new Map();

function presenceMapsEqual(prev: ProjectFilePresenceById, next: ProjectFilePresenceById): boolean {
	if (prev.size !== next.size) {
		return false;
	}
	for (const [fileId, prevUsers] of prev) {
		const nextUsers = next.get(fileId);
		if (!nextUsers || prevUsers.length !== nextUsers.length) {
			return false;
		}
		for (let i = 0; i < prevUsers.length; i += 1) {
			const a = prevUsers[i]!;
			const b = nextUsers[i]!;
			if (a.id !== b.id || a.name !== b.name || a.color !== b.color || a.image !== b.image) {
				return false;
			}
		}
	}
	return true;
}

export function useProjectFilePresence(
	awareness: Awareness | null,
	currentUserId: string | null,
): ProjectFilePresenceById {
	const selectPresence = useCallback(
		(states: Map<number, Record<string, unknown>>) =>
			getProjectFilePresenceById(states.values(), currentUserId),
		[currentUserId],
	);

	return useAwarenessSnapshot(awareness, selectPresence, noPresence, presenceMapsEqual);
}
