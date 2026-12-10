import {
	clampPresentationView,
	MAX_PRESENTATION_CLOCK_SKEW_MS,
} from "../../../shared/presentation-sync.ts";

export type PresentationZoomState = {
	zoom: number;
	originX: number;
	originY: number;
};

export type PresentationLaserState = {
	active: boolean;
	xPercent: number;
	yPercent: number;
};

export const DEFAULT_ZOOM_STATE: PresentationZoomState = {
	zoom: 1,
	originX: 50,
	originY: 50,
};

export const DEFAULT_LASER_STATE: PresentationLaserState = {
	active: false,
	xPercent: -1,
	yPercent: -1,
};

export type PresentationSyncState = {
	fileId: string;
	slideIndex: number;
	blanked?: boolean;
	demo?: boolean;
	updatedAt: number;
	viewUpdatedAt?: number;
	blankedUpdatedAt?: number;
	demoUpdatedAt?: number;
	userId: string;
	zoom: number;
	zoomOriginX: number;
	zoomOriginY: number;
	laserActive: boolean;
	laserXPercent: number;
	laserYPercent: number;
};

export type PresentationSyncSource = "local" | "channel" | "awareness";

export type PresentationSyncSnapshot = {
	slideIndex: number;
	blanked: boolean;
	demo: boolean;
	zoomState: PresentationZoomState;
	laserState: PresentationLaserState;
};

export type PresentationSyncClock = {
	maxTimestamp: number;
	viewUpdatedAt: number;
	blankedUpdatedAt: number;
	blankedSource: PresentationSyncSource | null;
	demoUpdatedAt: number;
	demoSource: PresentationSyncSource | null;
	hasLocalBlanking: boolean;
	hasLocalDemo: boolean;
};

export type PresentationControlOrigin = "local" | "awareness";

export type PresentationChannelStateMessage = {
	type: "state";
	state: PresentationSyncState;
	viewUpdatedAt: number;
	blankedUpdatedAt: number;
	demoUpdatedAt: number;
	blankedOrigin?: PresentationControlOrigin;
	demoOrigin?: PresentationControlOrigin;
};

export type PresentationChannelReleaseMessage = {
	type: "release";
	fileId: string;
	blankedUpdatedAt: number;
	demoUpdatedAt: number;
};

export type PresentationChannelMessage =
	| { type: "sync-request" }
	| PresentationChannelStateMessage
	| PresentationChannelReleaseMessage;

export type PresentationMergeResult = {
	snapshot: PresentationSyncSnapshot;
	clock: PresentationSyncClock;
	changed: {
		slideIndex: boolean;
		blanked: boolean;
		demo: boolean;
		zoomState: boolean;
		laserState: boolean;
	};
	supersededLocalControl: boolean;
	releasedAwarenessControls: {
		blankedUpdatedAt: number;
		demoUpdatedAt: number;
	};
};

export function presentationSyncChannelName(projectId: string, fileId: string): string {
	return `marp-collab.presentation-sync:${projectId}:${fileId}`;
}

export function isSameZoomState(a: PresentationZoomState, b: PresentationZoomState): boolean {
	return a.zoom === b.zoom && a.originX === b.originX && a.originY === b.originY;
}

export function isSameLaserState(a: PresentationLaserState, b: PresentationLaserState): boolean {
	return a.active === b.active && a.xPercent === b.xPercent && a.yPercent === b.yPercent;
}

export function createPresentationSyncClock(): PresentationSyncClock {
	return {
		maxTimestamp: 0,
		viewUpdatedAt: 0,
		blankedUpdatedAt: 0,
		blankedSource: null,
		demoUpdatedAt: 0,
		demoSource: null,
		hasLocalBlanking: false,
		hasLocalDemo: false,
	};
}

/**
 * Generates a strictly monotonic timestamp so rapid updates and clock skew
 * across devices never lose to an older peer state.
 */
export function nextPresentationTimestamp(maxTimestamp: number, now = Date.now()): number {
	return Math.max(now, maxTimestamp + 1);
}

/**
 * The server lowers timestamps to at most `MAX_PRESENTATION_CLOCK_SKEW_MS` ahead of its clock.
 * Accept that much plus this window's own clock skew, so a slow clock never drops states the
 * server let through, including ones peers built on top of them.
 */
const MAX_PEER_TIMESTAMP_AHEAD_MS = 2 * MAX_PRESENTATION_CLOCK_SKEW_MS;

export function parsePresentationSyncState(data: unknown): PresentationSyncState | null {
	if (!data || typeof data !== "object") {
		return null;
	}

	const payload = data as Partial<PresentationSyncState>;
	if (
		typeof payload.fileId !== "string" ||
		typeof payload.slideIndex !== "number" ||
		!Number.isFinite(payload.slideIndex) ||
		typeof payload.updatedAt !== "number" ||
		!Number.isFinite(payload.updatedAt) ||
		// A far-future timestamp would win every "newest state" comparison and lock the presentation.
		payload.updatedAt > Date.now() + MAX_PEER_TIMESTAMP_AHEAD_MS ||
		typeof payload.userId !== "string" ||
		typeof payload.zoom !== "number" ||
		!Number.isFinite(payload.zoom) ||
		typeof payload.zoomOriginX !== "number" ||
		!Number.isFinite(payload.zoomOriginX) ||
		typeof payload.zoomOriginY !== "number" ||
		!Number.isFinite(payload.zoomOriginY) ||
		typeof payload.laserActive !== "boolean" ||
		typeof payload.laserXPercent !== "number" ||
		!Number.isFinite(payload.laserXPercent) ||
		typeof payload.laserYPercent !== "number" ||
		!Number.isFinite(payload.laserYPercent)
	) {
		return null;
	}

	const viewUpdatedAt =
		payload.viewUpdatedAt === undefined
			? undefined
			: parseNonNegativeTimestamp(payload.viewUpdatedAt);
	const blankedUpdatedAt =
		payload.blankedUpdatedAt === undefined
			? undefined
			: parseNonNegativeTimestamp(payload.blankedUpdatedAt);
	const demoUpdatedAt =
		payload.demoUpdatedAt === undefined
			? undefined
			: parseNonNegativeTimestamp(payload.demoUpdatedAt);
	if (viewUpdatedAt === null || blankedUpdatedAt === null || demoUpdatedAt === null) {
		return null;
	}

	const state: PresentationSyncState = {
		fileId: payload.fileId,
		slideIndex: payload.slideIndex,
		blanked: typeof payload.blanked === "boolean" ? payload.blanked : undefined,
		demo: typeof payload.demo === "boolean" ? payload.demo : undefined,
		updatedAt: payload.updatedAt,
		...(viewUpdatedAt !== undefined ? { viewUpdatedAt } : {}),
		...(blankedUpdatedAt !== undefined ? { blankedUpdatedAt } : {}),
		...(demoUpdatedAt !== undefined ? { demoUpdatedAt } : {}),
		userId: payload.userId,
		zoom: payload.zoom,
		zoomOriginX: payload.zoomOriginX,
		zoomOriginY: payload.zoomOriginY,
		laserActive: payload.laserActive,
		laserXPercent: payload.laserXPercent,
		laserYPercent: payload.laserYPercent,
	};
	clampPresentationView(state);
	return state;
}

function parseNonNegativeTimestamp(value: unknown): number | null {
	if (
		typeof value !== "number" ||
		!Number.isFinite(value) ||
		value < 0 ||
		value > Date.now() + MAX_PEER_TIMESTAMP_AHEAD_MS
	) {
		return null;
	}
	return value;
}

function parseControlOrigin(value: unknown): PresentationControlOrigin | undefined {
	if (value === "local" || value === "awareness") {
		return value;
	}
	return undefined;
}

export function parsePresentationChannelMessage(data: unknown): PresentationChannelMessage | null {
	if (!data || typeof data !== "object") {
		return null;
	}

	const payload = data as Partial<Omit<PresentationChannelStateMessage, "type">> &
		Partial<Omit<PresentationChannelReleaseMessage, "type">> & {
			type?: unknown;
		};
	if (payload.type === "sync-request") {
		return { type: "sync-request" };
	}

	if (payload.type === "release") {
		const blankedUpdatedAt = parseNonNegativeTimestamp(payload.blankedUpdatedAt);
		const demoUpdatedAt = parseNonNegativeTimestamp(payload.demoUpdatedAt);
		if (typeof payload.fileId !== "string" || blankedUpdatedAt === null || demoUpdatedAt === null) {
			return null;
		}
		return {
			type: "release",
			fileId: payload.fileId,
			blankedUpdatedAt,
			demoUpdatedAt,
		};
	}

	if (payload.type !== "state") {
		return null;
	}

	const state = parsePresentationSyncState(payload.state);
	const viewUpdatedAt = parseNonNegativeTimestamp(payload.viewUpdatedAt);
	const blankedUpdatedAt = parseNonNegativeTimestamp(payload.blankedUpdatedAt);
	const demoUpdatedAt = parseNonNegativeTimestamp(payload.demoUpdatedAt);
	if (!state || viewUpdatedAt === null || blankedUpdatedAt === null || demoUpdatedAt === null) {
		return null;
	}

	return {
		type: "state",
		state,
		viewUpdatedAt,
		blankedUpdatedAt,
		demoUpdatedAt,
		blankedOrigin: parseControlOrigin(payload.blankedOrigin),
		demoOrigin: parseControlOrigin(payload.demoOrigin),
	};
}

export function buildAwarenessPresentationState(
	fileId: string,
	userId: string,
	isViewer: boolean,
	snapshot: PresentationSyncSnapshot,
	clock: PresentationSyncClock,
	updatedAt = clock.maxTimestamp,
): PresentationSyncState {
	return {
		fileId,
		slideIndex: snapshot.slideIndex,
		// Only windows that currently own a control publish its value to awareness.
		...(clock.hasLocalBlanking ? { blanked: snapshot.blanked } : {}),
		...(!isViewer && clock.hasLocalDemo ? { demo: snapshot.demo } : {}),
		updatedAt,
		viewUpdatedAt: clock.viewUpdatedAt,
		...(clock.hasLocalBlanking ? { blankedUpdatedAt: clock.blankedUpdatedAt } : {}),
		...(!isViewer && clock.hasLocalDemo ? { demoUpdatedAt: clock.demoUpdatedAt } : {}),
		userId,
		zoom: snapshot.zoomState.zoom,
		zoomOriginX: snapshot.zoomState.originX,
		zoomOriginY: snapshot.zoomState.originY,
		laserActive: snapshot.laserState.active,
		laserXPercent: snapshot.laserState.xPercent,
		laserYPercent: snapshot.laserState.yPercent,
	};
}

export function createLocalPresentationUpdate({
	fileId,
	userId,
	isViewer,
	snapshot,
	clock,
	changed,
	now = Date.now(),
}: {
	fileId: string;
	userId: string;
	isViewer: boolean;
	snapshot: PresentationSyncSnapshot;
	clock: PresentationSyncClock;
	changed: {
		view?: boolean;
		blanked?: boolean;
		demo?: boolean;
	};
	now?: number;
}): {
	clock: PresentationSyncClock;
	awarenessState: PresentationSyncState;
	channelMessage: PresentationChannelStateMessage;
} {
	const updatedAt = nextPresentationTimestamp(clock.maxTimestamp, now);
	const updateBlanked = Boolean(changed.blanked);
	const updateDemo = Boolean(changed.demo) && !isViewer;
	const updateView = Boolean(changed.view);

	const nextClock: PresentationSyncClock = {
		maxTimestamp: updatedAt,
		viewUpdatedAt: updateView ? updatedAt : clock.viewUpdatedAt,
		blankedUpdatedAt: updateBlanked ? updatedAt : clock.blankedUpdatedAt,
		blankedSource: updateBlanked ? "local" : clock.blankedSource,
		demoUpdatedAt: updateDemo ? updatedAt : clock.demoUpdatedAt,
		demoSource: updateDemo ? "local" : clock.demoSource,
		hasLocalBlanking: clock.hasLocalBlanking || updateBlanked,
		hasLocalDemo: clock.hasLocalDemo || updateDemo,
	};

	const awarenessState = buildAwarenessPresentationState(
		fileId,
		userId,
		isViewer,
		snapshot,
		nextClock,
		updatedAt,
	);

	const channelMessage: PresentationChannelStateMessage = {
		type: "state",
		state: {
			...awarenessState,
			...(updateBlanked ? { blanked: snapshot.blanked } : {}),
			...(updateDemo ? { demo: snapshot.demo } : {}),
		},
		viewUpdatedAt: updateView ? updatedAt : 0,
		blankedUpdatedAt: updateBlanked ? updatedAt : 0,
		demoUpdatedAt: updateDemo ? updatedAt : 0,
		...(updateBlanked ? { blankedOrigin: "local" } : {}),
		...(updateDemo ? { demoOrigin: "local" } : {}),
	};

	return {
		clock: nextClock,
		awarenessState,
		channelMessage,
	};
}

export function createSyncSnapshotChannelMessage(
	fileId: string,
	userId: string,
	snapshot: PresentationSyncSnapshot,
	clock: PresentationSyncClock,
): PresentationChannelStateMessage | null {
	if (clock.viewUpdatedAt === 0 && clock.blankedUpdatedAt === 0 && clock.demoUpdatedAt === 0) {
		return null;
	}

	return {
		type: "state",
		state: {
			fileId,
			slideIndex: snapshot.slideIndex,
			...(clock.blankedUpdatedAt > 0 ? { blanked: snapshot.blanked } : {}),
			...(clock.demoUpdatedAt > 0 ? { demo: snapshot.demo } : {}),
			updatedAt: clock.maxTimestamp,
			userId,
			zoom: snapshot.zoomState.zoom,
			zoomOriginX: snapshot.zoomState.originX,
			zoomOriginY: snapshot.zoomState.originY,
			laserActive: snapshot.laserState.active,
			laserXPercent: snapshot.laserState.xPercent,
			laserYPercent: snapshot.laserState.yPercent,
		},
		viewUpdatedAt: clock.viewUpdatedAt,
		blankedUpdatedAt: clock.blankedUpdatedAt,
		demoUpdatedAt: clock.demoUpdatedAt,
		...(clock.blankedUpdatedAt > 0
			? { blankedOrigin: clock.blankedSource === "awareness" ? "awareness" : "local" }
			: {}),
		...(clock.demoUpdatedAt > 0
			? { demoOrigin: clock.demoSource === "awareness" ? "awareness" : "local" }
			: {}),
	};
}

export function mergeIncomingChannelMessage(
	message: PresentationChannelStateMessage,
	fileId: string,
	snapshot: PresentationSyncSnapshot,
	clock: PresentationSyncClock,
): PresentationMergeResult {
	const nextSnapshot: PresentationSyncSnapshot = { ...snapshot };
	const nextClock: PresentationSyncClock = { ...clock };
	const changed = {
		slideIndex: false,
		blanked: false,
		demo: false,
		zoomState: false,
		laserState: false,
	};
	let supersededLocalControl = false;
	const releasedAwarenessControls = { blankedUpdatedAt: 0, demoUpdatedAt: 0 };

	if (message.state.fileId !== fileId) {
		return {
			snapshot: nextSnapshot,
			clock: nextClock,
			changed,
			supersededLocalControl,
			releasedAwarenessControls,
		};
	}

	nextClock.maxTimestamp = Math.max(
		nextClock.maxTimestamp,
		message.state.updatedAt,
		message.viewUpdatedAt,
		message.blankedUpdatedAt,
		message.demoUpdatedAt,
	);

	if (message.viewUpdatedAt > clock.viewUpdatedAt) {
		nextClock.viewUpdatedAt = message.viewUpdatedAt;

		if (message.state.slideIndex !== snapshot.slideIndex) {
			nextSnapshot.slideIndex = message.state.slideIndex;
			changed.slideIndex = true;
		}

		const nextZoom: PresentationZoomState = {
			zoom: message.state.zoom,
			originX: message.state.zoomOriginX,
			originY: message.state.zoomOriginY,
		};
		if (!isSameZoomState(snapshot.zoomState, nextZoom)) {
			nextSnapshot.zoomState = nextZoom;
			changed.zoomState = true;
		}

		const nextLaser: PresentationLaserState = {
			active: message.state.laserActive,
			xPercent: message.state.laserXPercent,
			yPercent: message.state.laserYPercent,
		};
		if (!isSameLaserState(snapshot.laserState, nextLaser)) {
			nextSnapshot.laserState = nextLaser;
			changed.laserState = true;
		}
	}

	if (message.state.blanked !== undefined && message.blankedUpdatedAt > clock.blankedUpdatedAt) {
		nextClock.blankedUpdatedAt = message.blankedUpdatedAt;
		nextClock.blankedSource = message.blankedOrigin === "awareness" ? "awareness" : "channel";
		if (nextClock.hasLocalBlanking) {
			nextClock.hasLocalBlanking = false;
			supersededLocalControl = true;
		}
		if (message.state.blanked !== snapshot.blanked) {
			nextSnapshot.blanked = message.state.blanked;
			changed.blanked = true;
		}
	} else if (
		message.state.blanked !== undefined &&
		message.blankedUpdatedAt > 0 &&
		message.blankedUpdatedAt === clock.blankedUpdatedAt &&
		message.blankedOrigin === "local" &&
		clock.blankedSource === "awareness"
	) {
		// Same-device provenance beats an earlier awareness delivery of the same update.
		nextClock.blankedSource = "channel";
	}

	if (message.state.demo !== undefined && message.demoUpdatedAt > clock.demoUpdatedAt) {
		nextClock.demoUpdatedAt = message.demoUpdatedAt;
		nextClock.demoSource = message.demoOrigin === "awareness" ? "awareness" : "channel";
		if (nextClock.hasLocalDemo) {
			nextClock.hasLocalDemo = false;
			supersededLocalControl = true;
		}
		if (message.state.demo !== snapshot.demo) {
			nextSnapshot.demo = message.state.demo;
			changed.demo = true;
		}
	} else if (
		message.state.demo !== undefined &&
		message.demoUpdatedAt > 0 &&
		message.demoUpdatedAt === clock.demoUpdatedAt &&
		message.demoOrigin === "local" &&
		clock.demoSource === "awareness"
	) {
		// Same-device provenance beats an earlier awareness delivery of the same update.
		nextClock.demoSource = "channel";
	}

	return {
		snapshot: nextSnapshot,
		clock: nextClock,
		changed,
		supersededLocalControl,
		releasedAwarenessControls,
	};
}

export function mergeIncomingChannelRelease(
	message: PresentationChannelReleaseMessage,
	fileId: string,
	snapshot: PresentationSyncSnapshot,
	clock: PresentationSyncClock,
): PresentationMergeResult {
	const nextSnapshot: PresentationSyncSnapshot = { ...snapshot };
	const nextClock: PresentationSyncClock = { ...clock };
	const changed = {
		slideIndex: false,
		blanked: false,
		demo: false,
		zoomState: false,
		laserState: false,
	};
	const releasedAwarenessControls = { blankedUpdatedAt: 0, demoUpdatedAt: 0 };

	if (message.fileId !== fileId) {
		return {
			snapshot: nextSnapshot,
			clock: nextClock,
			changed,
			supersededLocalControl: false,
			releasedAwarenessControls,
		};
	}

	if (
		message.blankedUpdatedAt > 0 &&
		clock.blankedSource === "awareness" &&
		clock.blankedUpdatedAt <= message.blankedUpdatedAt &&
		snapshot.blanked
	) {
		nextSnapshot.blanked = false;
		changed.blanked = true;
	}

	if (
		message.demoUpdatedAt > 0 &&
		clock.demoSource === "awareness" &&
		clock.demoUpdatedAt <= message.demoUpdatedAt &&
		snapshot.demo
	) {
		nextSnapshot.demo = false;
		changed.demo = true;
	}

	return {
		snapshot: nextSnapshot,
		clock: nextClock,
		changed,
		supersededLocalControl: false,
		releasedAwarenessControls,
	};
}

export function mergeIncomingAwarenessStates(
	peerStates: Iterable<PresentationSyncState>,
	fileId: string,
	snapshot: PresentationSyncSnapshot,
	clock: PresentationSyncClock,
	options: { connected: boolean },
): PresentationMergeResult {
	let newestView: { state: PresentationSyncState; updatedAt: number } | null = null;
	let newestBlanked: { state: PresentationSyncState; updatedAt: number } | null = null;
	let newestDemo: { state: PresentationSyncState; updatedAt: number } | null = null;
	let maxPeerUpdatedAt = 0;

	for (const state of peerStates) {
		if (state.fileId !== fileId) {
			continue;
		}
		maxPeerUpdatedAt = Math.max(maxPeerUpdatedAt, state.updatedAt);

		const stateViewUpdatedAt = state.viewUpdatedAt ?? state.updatedAt;
		if (!newestView || stateViewUpdatedAt > newestView.updatedAt) {
			newestView = { state, updatedAt: stateViewUpdatedAt };
		}

		if (state.blanked !== undefined) {
			const stateBlankedUpdatedAt = state.blankedUpdatedAt ?? state.updatedAt;
			if (!newestBlanked || stateBlankedUpdatedAt > newestBlanked.updatedAt) {
				newestBlanked = { state, updatedAt: stateBlankedUpdatedAt };
			}
		}

		if (state.demo !== undefined) {
			const stateDemoUpdatedAt = state.demoUpdatedAt ?? state.updatedAt;
			if (!newestDemo || stateDemoUpdatedAt > newestDemo.updatedAt) {
				newestDemo = { state, updatedAt: stateDemoUpdatedAt };
			}
		}
	}

	const nextSnapshot: PresentationSyncSnapshot = { ...snapshot };
	const nextClock: PresentationSyncClock = {
		...clock,
		maxTimestamp: Math.max(
			clock.maxTimestamp,
			maxPeerUpdatedAt,
			newestView?.updatedAt ?? 0,
			newestBlanked?.updatedAt ?? 0,
			newestDemo?.updatedAt ?? 0,
		),
	};
	const changed = {
		slideIndex: false,
		blanked: false,
		demo: false,
		zoomState: false,
		laserState: false,
	};
	let supersededLocalControl = false;
	const releasedAwarenessControls = { blankedUpdatedAt: 0, demoUpdatedAt: 0 };

	if (newestView && newestView.updatedAt > clock.viewUpdatedAt) {
		nextClock.viewUpdatedAt = newestView.updatedAt;

		if (newestView.state.slideIndex !== snapshot.slideIndex) {
			nextSnapshot.slideIndex = newestView.state.slideIndex;
			changed.slideIndex = true;
		}

		const nextZoom: PresentationZoomState = {
			zoom: newestView.state.zoom,
			originX: newestView.state.zoomOriginX,
			originY: newestView.state.zoomOriginY,
		};
		if (!isSameZoomState(snapshot.zoomState, nextZoom)) {
			nextSnapshot.zoomState = nextZoom;
			changed.zoomState = true;
		}

		const nextLaser: PresentationLaserState = {
			active: newestView.state.laserActive,
			xPercent: newestView.state.laserXPercent,
			yPercent: newestView.state.laserYPercent,
		};
		if (!isSameLaserState(snapshot.laserState, nextLaser)) {
			nextSnapshot.laserState = nextLaser;
			changed.laserState = true;
		}
	}

	if (newestBlanked && newestBlanked.updatedAt > clock.blankedUpdatedAt) {
		nextClock.blankedUpdatedAt = newestBlanked.updatedAt;
		nextClock.blankedSource = "awareness";
		if (nextClock.hasLocalBlanking) {
			nextClock.hasLocalBlanking = false;
			supersededLocalControl = true;
		}
		if (newestBlanked.state.blanked !== snapshot.blanked) {
			nextSnapshot.blanked = newestBlanked.state.blanked === true;
			changed.blanked = true;
		}
	} else if (
		!newestBlanked &&
		options.connected &&
		clock.blankedSource === "awareness" &&
		snapshot.blanked
	) {
		nextSnapshot.blanked = false;
		changed.blanked = true;
		releasedAwarenessControls.blankedUpdatedAt = clock.blankedUpdatedAt;
	}

	if (newestDemo && newestDemo.updatedAt > clock.demoUpdatedAt) {
		nextClock.demoUpdatedAt = newestDemo.updatedAt;
		nextClock.demoSource = "awareness";
		if (nextClock.hasLocalDemo) {
			nextClock.hasLocalDemo = false;
			supersededLocalControl = true;
		}
		if (newestDemo.state.demo !== snapshot.demo) {
			nextSnapshot.demo = newestDemo.state.demo === true;
			changed.demo = true;
		}
	} else if (
		!newestDemo &&
		options.connected &&
		clock.demoSource === "awareness" &&
		snapshot.demo
	) {
		nextSnapshot.demo = false;
		changed.demo = true;
		releasedAwarenessControls.demoUpdatedAt = clock.demoUpdatedAt;
	}

	return {
		snapshot: nextSnapshot,
		clock: nextClock,
		changed,
		supersededLocalControl,
		releasedAwarenessControls,
	};
}
