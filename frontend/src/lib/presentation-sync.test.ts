import { describe, test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import {
	DEFAULT_LASER_STATE,
	DEFAULT_ZOOM_STATE,
	createLocalPresentationUpdate,
	createPresentationSyncClock,
	createSyncSnapshotChannelMessage,
	mergeIncomingAwarenessStates,
	mergeIncomingChannelMessage,
	mergeIncomingChannelRelease,
	nextPresentationTimestamp,
	parsePresentationChannelMessage,
	parsePresentationSyncState,
	type PresentationSyncClock,
	type PresentationSyncSnapshot,
	type PresentationSyncState,
} from "./presentation-sync.ts";
import { MAX_PRESENTATION_CLOCK_SKEW_MS } from "../../../shared/presentation-sync.ts";

let serverNow = Date.now();

/**
 * Mirrors the server, which lowers presentation timestamps to its clock plus the allowed skew.
 * Each relayed update arrives a little later than the previous one.
 */
function relayThroughServer(state: Record<string, unknown>): PresentationSyncState | null {
	serverNow = Math.max(serverNow + 20, Date.now());
	const relayed: Record<string, unknown> = { ...state };
	for (const key of ["updatedAt", "viewUpdatedAt", "blankedUpdatedAt", "demoUpdatedAt"]) {
		if (key in relayed) {
			const value = relayed[key];
			relayed[key] =
				typeof value === "number" && Number.isFinite(value)
					? Math.min(value, serverNow + MAX_PRESENTATION_CLOCK_SKEW_MS)
					: undefined;
		}
	}
	return parsePresentationSyncState(relayed);
}

type PresentationWindow = {
	userId: string;
	snapshot: PresentationSyncSnapshot;
	clock: PresentationSyncClock;
	clockOffset: number;
};

function presentationWindow(userId: string, clockOffset: number): PresentationWindow {
	return { userId, snapshot: baseSnapshot(), clock: createPresentationSyncClock(), clockOffset };
}

function goToSlide(window: PresentationWindow, slideIndex: number): PresentationSyncState | null {
	window.snapshot = { ...window.snapshot, slideIndex };
	const update = createLocalPresentationUpdate({
		fileId: "presentation.md",
		userId: window.userId,
		isViewer: false,
		snapshot: window.snapshot,
		clock: window.clock,
		changed: { view: true },
		now: serverNow + window.clockOffset,
	});
	window.clock = update.clock;
	return relayThroughServer(update.awarenessState);
}

function receive(window: PresentationWindow, peerStates: Array<PresentationSyncState | null>) {
	const merged = mergeIncomingAwarenessStates(
		peerStates.filter((state) => state !== null),
		"presentation.md",
		window.snapshot,
		window.clock,
		{ connected: true },
	);
	window.snapshot = merged.snapshot;
	window.clock = merged.clock;
}

function baseSnapshot(overrides: Partial<PresentationSyncSnapshot> = {}): PresentationSyncSnapshot {
	return {
		slideIndex: 0,
		blanked: false,
		demo: false,
		zoomState: DEFAULT_ZOOM_STATE,
		laserState: DEFAULT_LASER_STATE,
		...overrides,
	};
}

describe("presentation sync", () => {
	test("advances timestamps monotonically despite clock skew or same-millisecond changes", () => {
		equal(nextPresentationTimestamp(0, 1_000), 1_000);
		// Remote peer clock is 10 seconds ahead of local Date.now().
		equal(nextPresentationTimestamp(11_000, 1_000), 11_001);
		// Rapid sequential change within the same millisecond.
		equal(nextPresentationTimestamp(11_001, 1_000), 11_002);
	});

	test("keeps windows with skewed clocks following each other", () => {
		const presenter = presentationWindow("u1", 60_000);
		const viewer = presentationWindow("u2", -60_000);

		const presenterState = goToSlide(presenter, 3);
		receive(viewer, [presenterState]);
		equal(viewer.snapshot.slideIndex, 3);

		// The slow window outbids the fast one's timestamp, so the fast window follows it.
		const viewerState = goToSlide(viewer, 5);
		receive(presenter, [viewerState]);
		equal(presenter.snapshot.slideIndex, 5);

		receive(viewer, [goToSlide(presenter, 6)]);
		equal(viewer.snapshot.slideIndex, 6);
	});

	test("recovers from peers sending oversized or invalid timestamps", () => {
		const presenter = presentationWindow("u1", 0);
		const viewer = presentationWindow("u2", 0);
		let presenterState = goToSlide(presenter, 1);
		receive(viewer, [presenterState]);

		for (const timestamp of [
			2 ** 53,
			Number.MAX_VALUE,
			Number.POSITIVE_INFINITY,
			Number.NaN,
			Date.now() + 60 * 60_000,
		]) {
			const hostile = {
				...presenterState,
				userId: "u3",
				slideIndex: 9,
				updatedAt: timestamp,
				viewUpdatedAt: timestamp,
			};
			// Unrelayed values are never accepted.
			equal(parsePresentationSyncState(hostile), null);

			// Peers keep the hostile state in their awareness while the presenter moves on.
			const relayed = relayThroughServer(hostile);
			receive(presenter, [relayed]);
			receive(viewer, [presenterState, relayed]);
			presenterState = goToSlide(presenter, presenter.snapshot.slideIndex === 1 ? 2 : 1);
			receive(viewer, [presenterState, relayed]);
			equal(viewer.snapshot.slideIndex, presenter.snapshot.slideIndex, String(timestamp));
			ok(Number.isSafeInteger(viewer.clock.maxTimestamp));

			// Control can also move back from the viewer to the presenter.
			const viewerState = goToSlide(viewer, 4);
			receive(presenter, [relayed, viewerState]);
			equal(presenter.snapshot.slideIndex, 4, String(timestamp));
			presenterState = goToSlide(presenter, 1);
			receive(viewer, [presenterState, relayed]);
			equal(viewer.snapshot.slideIndex, 1, String(timestamp));
		}
	});

	test("syncs presenter and clean screen over local channel without WebSocket and deduplicates late awareness", () => {
		const fileId = "presentation.md";
		let presenterSnapshot = baseSnapshot({ slideIndex: 1 });
		let presenterClock = createPresentationSyncClock();

		const update1 = createLocalPresentationUpdate({
			fileId,
			userId: "u1",
			isViewer: false,
			snapshot: presenterSnapshot,
			clock: presenterClock,
			changed: { view: true },
			now: 5_000,
		});
		presenterClock = update1.clock;

		// Viewer receives immediately via BroadcastChannel.
		let viewerSnapshot = baseSnapshot();
		let viewerClock = createPresentationSyncClock();
		const appliedChannel = mergeIncomingChannelMessage(
			update1.channelMessage,
			fileId,
			viewerSnapshot,
			viewerClock,
		);
		viewerSnapshot = appliedChannel.snapshot;
		viewerClock = appliedChannel.clock;
		equal(viewerSnapshot.slideIndex, 1);
		equal(appliedChannel.changed.slideIndex, true);

		// Duplicate delivery via WebSocket awareness later is ignored cleanly.
		const duplicateAwareness = mergeIncomingAwarenessStates(
			[update1.awarenessState],
			fileId,
			viewerSnapshot,
			viewerClock,
			{ connected: true },
		);
		equal(duplicateAwareness.changed.slideIndex, false);
		equal(duplicateAwareness.snapshot.slideIndex, 1);

		// Viewer navigates locally to slide 2; presenter applies immediately via BroadcastChannel.
		viewerSnapshot = { ...viewerSnapshot, slideIndex: 2 };
		const update2 = createLocalPresentationUpdate({
			fileId,
			userId: "u1",
			isViewer: true,
			snapshot: viewerSnapshot,
			clock: viewerClock,
			changed: { view: true },
			now: 5_000, // Even within the same millisecond!
		});
		equal(update2.awarenessState.updatedAt, 5_001);

		const appliedOnPresenter = mergeIncomingChannelMessage(
			update2.channelMessage,
			fileId,
			presenterSnapshot,
			presenterClock,
		);
		equal(appliedOnPresenter.snapshot.slideIndex, 2);
		equal(appliedOnPresenter.changed.slideIndex, true);
	});

	test("preserves local blanking and demo state when WebSocket disconnects", () => {
		const fileId = "presentation.md";
		const presenterSnapshot = baseSnapshot({ slideIndex: 4, blanked: true, demo: true });

		const blankUpdate = createLocalPresentationUpdate({
			fileId,
			userId: "u1",
			isViewer: false,
			snapshot: presenterSnapshot,
			clock: createPresentationSyncClock(),
			changed: { blanked: true, demo: true },
			now: 2_000,
		});

		// Clean screen receives state over BroadcastChannel.
		const channelApplied = mergeIncomingChannelMessage(
			blankUpdate.channelMessage,
			fileId,
			baseSnapshot(),
			createPresentationSyncClock(),
		);
		equal(channelApplied.snapshot.blanked, true);
		equal(channelApplied.snapshot.demo, true);

		// WebSocket drops: awareness becomes empty while disconnected.
		const afterDisconnect = mergeIncomingAwarenessStates(
			[],
			fileId,
			channelApplied.snapshot,
			channelApplied.clock,
			{ connected: false },
		);
		equal(afterDisconnect.snapshot.blanked, true);
		equal(afterDisconnect.snapshot.demo, true);
		equal(afterDisconnect.changed.blanked, false);
		equal(afterDisconnect.changed.demo, false);
	});

	test("clears awareness-owned demo when a remote presenter disconnects while still connected", () => {
		const fileId = "presentation.md";
		const remoteDemo = createLocalPresentationUpdate({
			fileId,
			userId: "remote",
			isViewer: false,
			snapshot: baseSnapshot({ demo: true }),
			clock: createPresentationSyncClock(),
			changed: { demo: true },
			now: 3_000,
		}).awarenessState;

		const joined = mergeIncomingAwarenessStates(
			[remoteDemo],
			fileId,
			baseSnapshot(),
			createPresentationSyncClock(),
			{ connected: true },
		);
		equal(joined.snapshot.demo, true);

		// Remote presenter closes their tab while viewer remains connected.
		const afterRemoteLeft = mergeIncomingAwarenessStates(
			[],
			fileId,
			joined.snapshot,
			joined.clock,
			{ connected: true },
		);
		equal(afterRemoteLeft.snapshot.demo, false);
		equal(afterRemoteLeft.changed.demo, true);
	});

	test("sync-request snapshot carries original per-field timestamps without inflating them", () => {
		const fileId = "presentation.md";
		let clock = createPresentationSyncClock();
		let snapshot = baseSnapshot({ slideIndex: 3 });

		const slideUpdate = createLocalPresentationUpdate({
			fileId,
			userId: "u1",
			isViewer: false,
			snapshot,
			clock,
			changed: { view: true },
			now: 1_000,
		});
		clock = slideUpdate.clock;

		snapshot = { ...snapshot, blanked: true };
		const blankUpdate = createLocalPresentationUpdate({
			fileId,
			userId: "u1",
			isViewer: false,
			snapshot,
			clock,
			changed: { blanked: true },
			now: 2_000,
		});
		clock = blankUpdate.clock;

		const reply = createSyncSnapshotChannelMessage(fileId, "u1", snapshot, clock);
		equal(reply !== null, true);
		equal(reply?.viewUpdatedAt, 1_000);
		equal(reply?.blankedUpdatedAt, 2_000);
		equal(reply?.demoUpdatedAt, 0);

		const lateJoiner = mergeIncomingChannelMessage(
			reply!,
			fileId,
			baseSnapshot(),
			createPresentationSyncClock(),
		);
		equal(lateJoiner.snapshot.slideIndex, 3);
		equal(lateJoiner.snapshot.blanked, true);
		equal(lateJoiner.snapshot.demo, false);
		equal(lateJoiner.clock.viewUpdatedAt, 1_000);
		equal(lateJoiner.clock.blankedUpdatedAt, 2_000);
	});

	test("marks superseded local demo/blanking control when another presenter overrides it", () => {
		const fileId = "presentation.md";
		const presenter1Start = createLocalPresentationUpdate({
			fileId,
			userId: "u1",
			isViewer: false,
			snapshot: baseSnapshot({ demo: true }),
			clock: createPresentationSyncClock(),
			changed: { demo: true },
			now: 1_000,
		});

		const presenter2Stop = createLocalPresentationUpdate({
			fileId,
			userId: "u2",
			isViewer: false,
			snapshot: baseSnapshot({ demo: false }),
			clock: presenter1Start.clock,
			changed: { demo: true },
			now: 2_000,
		});

		const mergedOnPresenter1 = mergeIncomingAwarenessStates(
			[presenter2Stop.awarenessState],
			fileId,
			baseSnapshot({ demo: true }),
			presenter1Start.clock,
			{ connected: true },
		);
		equal(mergedOnPresenter1.snapshot.demo, false);
		equal(mergedOnPresenter1.clock.hasLocalDemo, false);
		equal(mergedOnPresenter1.supersededLocalControl, true);
	});

	test("preserves remote awareness origin across sync-request replies so clean screens unblank when the remote owner leaves", () => {
		const fileId = "presentation.md";
		const phoneBlank = createLocalPresentationUpdate({
			fileId,
			userId: "phone",
			isViewer: false,
			snapshot: baseSnapshot({ blanked: true }),
			clock: createPresentationSyncClock(),
			changed: { blanked: true },
			now: 4_000,
		}).awarenessState;

		// Laptop presenter learns blanking from the phone via awareness.
		const presenterJoined = mergeIncomingAwarenessStates(
			[phoneBlank],
			fileId,
			baseSnapshot(),
			createPresentationSyncClock(),
			{ connected: true },
		);
		equal(presenterJoined.snapshot.blanked, true);
		equal(presenterJoined.clock.blankedSource, "awareness");

		// A newly opened clean screen receives the snapshot from the presenter over BroadcastChannel.
		const snapshotReply = createSyncSnapshotChannelMessage(
			fileId,
			"laptop",
			presenterJoined.snapshot,
			presenterJoined.clock,
		);
		equal(snapshotReply?.blankedOrigin, "awareness");

		const viewerSynced = mergeIncomingChannelMessage(
			snapshotReply!,
			fileId,
			baseSnapshot(),
			createPresentationSyncClock(),
		);
		equal(viewerSynced.snapshot.blanked, true);
		equal(viewerSynced.clock.blankedSource, "awareness");

		// When the phone disconnects, both the presenter (via awareness) and clean screen
		// (via awareness or BroadcastChannel release) unblank cleanly.
		const presenterAfterPhoneLeft = mergeIncomingAwarenessStates(
			[],
			fileId,
			presenterJoined.snapshot,
			presenterJoined.clock,
			{ connected: true },
		);
		equal(presenterAfterPhoneLeft.snapshot.blanked, false);
		equal(presenterAfterPhoneLeft.releasedAwarenessControls.blankedUpdatedAt, 4_000);

		const viewerAfterRelease = mergeIncomingChannelRelease(
			{
				type: "release",
				fileId,
				blankedUpdatedAt: presenterAfterPhoneLeft.releasedAwarenessControls.blankedUpdatedAt,
				demoUpdatedAt: presenterAfterPhoneLeft.releasedAwarenessControls.demoUpdatedAt,
			},
			fileId,
			viewerSynced.snapshot,
			viewerSynced.clock,
		);
		equal(viewerAfterRelease.snapshot.blanked, false);
		equal(viewerAfterRelease.changed.blanked, true);
	});

	test("keeps per-field awareness timestamps separate so blanking during a demo never revokes local demo ownership", () => {
		const fileId = "presentation.md";
		let presenterSnapshot = baseSnapshot({ demo: true });
		let presenterClock = createPresentationSyncClock();

		const demoUpdate = createLocalPresentationUpdate({
			fileId,
			userId: "u1",
			isViewer: false,
			snapshot: presenterSnapshot,
			clock: presenterClock,
			changed: { demo: true },
			now: 1_000,
		});
		presenterClock = demoUpdate.clock;

		// Audience receives the demo start over BroadcastChannel, then awareness.
		let audienceSnapshot = baseSnapshot();
		let audienceClock = createPresentationSyncClock();
		const audienceDemoChannel = mergeIncomingChannelMessage(
			demoUpdate.channelMessage,
			fileId,
			audienceSnapshot,
			audienceClock,
		);
		audienceSnapshot = audienceDemoChannel.snapshot;
		audienceClock = audienceDemoChannel.clock;

		const audienceDemoAwareness = mergeIncomingAwarenessStates(
			[demoUpdate.awarenessState],
			fileId,
			audienceSnapshot,
			audienceClock,
			{ connected: true },
		);
		audienceSnapshot = audienceDemoAwareness.snapshot;
		audienceClock = audienceDemoAwareness.clock;
		equal(audienceClock.demoSource, "channel");
		equal(audienceClock.demoUpdatedAt, 1_000);

		// Presenter blanks the screen at a later timestamp while the demo stays active.
		presenterSnapshot = { ...presenterSnapshot, blanked: true };
		const blankUpdate = createLocalPresentationUpdate({
			fileId,
			userId: "u1",
			isViewer: false,
			snapshot: presenterSnapshot,
			clock: presenterClock,
			changed: { blanked: true },
			now: 2_000,
		});
		presenterClock = blankUpdate.clock;
		equal(blankUpdate.awarenessState.blankedUpdatedAt, 2_000);
		equal(blankUpdate.awarenessState.demoUpdatedAt, 1_000);
		equal(blankUpdate.awarenessState.viewUpdatedAt, 0);

		const audienceBlankChannel = mergeIncomingChannelMessage(
			blankUpdate.channelMessage,
			fileId,
			audienceSnapshot,
			audienceClock,
		);
		audienceSnapshot = audienceBlankChannel.snapshot;
		audienceClock = audienceBlankChannel.clock;

		const audienceBlankAwareness = mergeIncomingAwarenessStates(
			[blankUpdate.awarenessState],
			fileId,
			audienceSnapshot,
			audienceClock,
			{ connected: true },
		);
		audienceSnapshot = audienceBlankAwareness.snapshot;
		audienceClock = audienceBlankAwareness.clock;
		equal(audienceClock.demoUpdatedAt, 1_000);
		equal(audienceClock.demoSource, "channel");
		equal(audienceClock.blankedUpdatedAt, 2_000);
		equal(audienceClock.blankedSource, "channel");

		// A new window requests a snapshot; audience replies over BroadcastChannel and
		// presenter also hears that reply without losing demo ownership.
		const snapshotReply = createSyncSnapshotChannelMessage(
			fileId,
			"u1",
			audienceSnapshot,
			audienceClock,
		);
		equal(snapshotReply?.demoUpdatedAt, 1_000);
		equal(snapshotReply?.demoOrigin, "local");

		const presenterAfterEcho = mergeIncomingChannelMessage(
			snapshotReply!,
			fileId,
			presenterSnapshot,
			presenterClock,
		);
		equal(presenterAfterEcho.supersededLocalControl, false);
		equal(presenterAfterEcho.clock.hasLocalDemo, true);
		equal(presenterAfterEcho.snapshot.demo, true);
	});

	test("upgrades equal-timestamp awareness provenance to channel when a same-device peer confirms local ownership", () => {
		const fileId = "presentation.md";
		const demoUpdate = createLocalPresentationUpdate({
			fileId,
			userId: "u1",
			isViewer: false,
			snapshot: baseSnapshot({ demo: true }),
			clock: createPresentationSyncClock(),
			changed: { demo: true },
			now: 3_000,
		});

		// Suppose WebSocket awareness arrived before the BroadcastChannel reply.
		const viaAwareness = mergeIncomingAwarenessStates(
			[demoUpdate.awarenessState],
			fileId,
			baseSnapshot(),
			createPresentationSyncClock(),
			{ connected: true },
		);
		equal(viaAwareness.clock.demoSource, "awareness");

		const viaChannel = mergeIncomingChannelMessage(
			demoUpdate.channelMessage,
			fileId,
			viaAwareness.snapshot,
			viaAwareness.clock,
		);
		equal(viaChannel.clock.demoSource, "channel");
	});

	test("validates sync state and channel messages", () => {
		const state = parsePresentationSyncState({
			fileId: "presentation.md",
			slideIndex: 2.8,
			blanked: true,
			updatedAt: 100,
			userId: "u1",
			zoom: 1,
			zoomOriginX: 50,
			zoomOriginY: 50,
			laserActive: false,
			laserXPercent: -1,
			laserYPercent: -1,
		});
		equal(state?.slideIndex, 2);
		equal(state?.blanked, true);
		// Out-of-range views from peers are clamped to what every window can display.
		const extreme = parsePresentationSyncState({
			...state,
			slideIndex: 1e300,
			zoom: 0.0001,
			zoomOriginX: 1e6,
			zoomOriginY: -1e6,
			laserXPercent: -1e6,
			laserYPercent: 1e6,
		});
		equal(extreme?.slideIndex, 100_000);
		equal(extreme?.zoom, 1);
		equal(extreme?.zoomOriginX, 100);
		equal(extreme?.zoomOriginY, 0);
		equal(extreme?.laserXPercent, -1);
		equal(extreme?.laserYPercent, 100);
		equal(parsePresentationSyncState({ ...state, zoom: 1e6 })?.zoom, 4);
		equal(parsePresentationSyncState({ fileId: 123 }), null);
		// Far-future timestamps would win every comparison and lock the presentation.
		const farFuture = Date.now() + 60 * 60_000;
		equal(parsePresentationSyncState({ ...state, updatedAt: farFuture }), null);
		equal(parsePresentationSyncState({ ...state, viewUpdatedAt: farFuture }), null);
		equal(parsePresentationSyncState({ ...state, demoUpdatedAt: farFuture }), null);

		deepEqual(parsePresentationChannelMessage({ type: "sync-request" }), {
			type: "sync-request",
		});
		equal(
			parsePresentationChannelMessage({
				type: "state",
				state,
				viewUpdatedAt: -1,
				blankedUpdatedAt: 0,
				demoUpdatedAt: 0,
			}),
			null,
		);
	});
});
