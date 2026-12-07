import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { HocuspocusProvider } from "@hocuspocus/provider";
import { toast } from "sonner";
import type { Awareness } from "y-protocols/awareness.js";
import * as Y from "yjs";
import { API_URL } from "@/lib/config";
import type { PresenceUser, SessionUser } from "@/lib/types";
import {
	DOCUMENT_CONTENT_KEY,
	GIT_SYNC_REJECTION_REASON,
	PROJECT_PRESENCE_DOCUMENT_ID,
	REJECTED_UPDATE_REASON_PREFIX,
	toDocumentName,
} from "../../../shared/collaboration.ts";

type CollabState = {
	yText: Y.Text | null;
	awareness: Awareness | null;
	undoManager: Y.UndoManager | null;
	status: "connecting" | "connected" | "disconnected" | "syncing";
	readOnly: boolean;
	synced: boolean;
	/** Compare with the requested document name. State can lag a file switch by one render. */
	documentName: string | null;
};

const defaultState: CollabState = {
	yText: null,
	awareness: null,
	undoManager: null,
	status: "disconnected",
	readOnly: true,
	synced: false,
	documentName: null,
};

const palette = ["#f97316", "#16a34a", "#0ea5e9", "#e11d48", "#0891b2", "#ca8a04"];

const hashString = (value: string): number => {
	let hash = 0;
	for (let index = 0; index < value.length; index += 1) {
		hash = (hash << 5) - hash + value.charCodeAt(index);
		hash |= 0;
	}
	return Math.abs(hash);
};

export const usePresenceUser = (sessionUser: SessionUser | null): PresenceUser => {
	const { id, email, name, image } = sessionUser ?? {};
	return useMemo(() => {
		if (!id) {
			return { userId: "", userName: "", color: "#0ea5e9", image: null };
		}
		const seed = id;
		return {
			userId: id,
			userName: name || email || "",
			color: palette[hashString(seed) % palette.length] ?? "#0ea5e9",
			image: image ?? null,
		};
	}, [id, email, name, image]);
};

export const useCollabDocument = (
	documentName: string | null,
	sessionUser: SessionUser | null,
	user: PresenceUser,
	reloadKey = 0,
): CollabState => {
	const sessionUserId = sessionUser?.id;
	const [state, setState] = useState<CollabState>(defaultState);
	// Bumped when the server refuses an edit, to start over from the server's copy.
	const [refusals, setRefusals] = useState(0);

	useEffect(() => {
		// The cleanup of the previous document already reset the state.
		if (!documentName || !sessionUserId) {
			return;
		}

		const yDoc = new Y.Doc();
		const yText = yDoc.getText(DOCUMENT_CONTENT_KEY);
		const undoManager = new Y.UndoManager(yText);
		let gitSyncing = false;
		let refused = false;
		let writable = false;
		let retryTimer: ReturnType<typeof setTimeout> | undefined;
		const retryDocument = () => {
			clearTimeout(retryTimer);
			// Reconnect the socket instead of detaching and attaching the provider. A detach sends a
			// Close message the server queues for the next connection under this name, which then
			// closes the new connection right after it authenticates. The socket reconnects by itself.
			retryTimer = setTimeout(() => {
				provider.configuration.websocketProvider.webSocket?.close();
			}, 1000);
		};

		const provider = new HocuspocusProvider({
			url: `${API_URL}/collab`,
			name: documentName,
			document: yDoc,
			onStatus: ({ status }) => {
				setState((current) => ({
					...current,
					status: gitSyncing && status !== "connected" ? "syncing" : status,
				}));
			},
			onClose: ({ event }) => {
				if (event.reason?.startsWith(REJECTED_UPDATE_REASON_PREFIX)) {
					// Reconnecting would send the refused edit again. Drop the local copy instead.
					if (!refused) {
						refused = true;
						toast.error("Your recent changes were not saved", {
							id: "collab-refused",
							description: event.reason.slice(REJECTED_UPDATE_REASON_PREFIX.length),
						});
						setRefusals((count) => count + 1);
					}
					return;
				}
				writable = false;
				setState((current) => ({
					...current,
					status: gitSyncing ? "syncing" : "disconnected",
					synced: false,
					readOnly: true,
				}));
				if (event.code === 1000) {
					retryDocument();
				}
			},
			onAuthenticationFailed: ({ reason }) => {
				writable = false;
				gitSyncing = reason === GIT_SYNC_REJECTION_REASON;
				if (gitSyncing) {
					retryDocument();
					setState((current) => ({ ...current, status: "syncing", synced: false, readOnly: true }));
				}
			},
			onSynced: () => {
				setState((current) => ({
					...current,
					status: "connected",
					synced: true,
					readOnly: !writable,
				}));
			},
			onAuthenticated: ({ scope }) => {
				gitSyncing = false;
				clearTimeout(retryTimer);
				// Stay read-only until synced. An edit sent before the handshake can depend on changes
				// the server lost, and the server would refuse it.
				writable = scope !== "readonly";
			},
		});

		provider.setAwarenessField("user", {
			id: user.userId,
			name: user.userName,
			color: user.color,
			image: user.image,
		});

		// oxlint-disable-next-line react/set-state-in-effect
		setState({
			yText,
			awareness: provider.awareness,
			undoManager,
			status: "connecting",
			readOnly: true,
			synced: false,
			documentName,
		});

		return () => {
			clearTimeout(retryTimer);
			provider.destroy();
			yDoc.destroy();
			setState(defaultState);
		};
	}, [documentName, reloadKey, refusals, user, sessionUserId]);

	return state;
};

export const useProjectPresence = (
	projectId: string | null,
	sessionUser: SessionUser | null,
	user: PresenceUser,
	activeFileId: string | null,
	onStatelessMessage?: (payload: string) => void,
): Awareness | null => {
	const sessionUserId = sessionUser?.id;
	const [awareness, setAwareness] = useState<Awareness | null>(null);
	const providerRef = useRef<HocuspocusProvider | null>(null);
	const handleStatelessMessage = useEffectEvent((payload: string) => {
		onStatelessMessage?.(payload);
	});

	useEffect(() => {
		// The cleanup of the previous connection already reset the awareness.
		if (!projectId || !sessionUserId) {
			return;
		}

		const yDoc = new Y.Doc();
		const provider = new HocuspocusProvider({
			url: `${API_URL}/collab`,
			name: toDocumentName(projectId, PROJECT_PRESENCE_DOCUMENT_ID),
			document: yDoc,
			onStateless: ({ payload }: { payload: string }) => {
				handleStatelessMessage(payload);
			},
		});

		providerRef.current = provider;
		// oxlint-disable-next-line react/set-state-in-effect
		setAwareness(provider.awareness);

		return () => {
			providerRef.current = null;
			provider.destroy();
			yDoc.destroy();
			setAwareness(null);
		};
	}, [projectId, sessionUserId]);

	useEffect(() => {
		const provider = providerRef.current;
		if (!provider) {
			return;
		}

		provider.setAwarenessField("user", {
			id: user.userId,
			name: user.userName,
			color: user.color,
			image: user.image,
		});
	}, [awareness, user]);

	useEffect(() => {
		const provider = providerRef.current;
		if (!provider) {
			return;
		}

		provider.setAwarenessField(
			"activeFile",
			activeFileId
				? {
						fileId: activeFileId,
						updatedAt: Date.now(),
					}
				: null,
		);

		return () => {
			if (providerRef.current === provider) {
				provider.setAwarenessField("activeFile", null);
			}
		};
	}, [activeFileId, awareness]);

	return awareness;
};
