import { afterEach, describe, test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import {
	forgetAwarenessClients,
	releaseAwarenessClients,
	sanitizeAwarenessUpdate,
} from "./awareness.ts";
import { MAX_PRESENTATION_CLOCK_SKEW_MS } from "../../../shared/presentation-sync.ts";

const context = {
	userId: "user-1",
	userName: "Ada",
	userImage: "https://example.com/a.png",
	readOnly: false,
};
const connection = {} as never;
const now = 1_000_000;

function update(
	socketId: string,
	states: Map<number, Record<string, unknown>>,
	removedClients = new Set<number>(),
	userId = context.userId,
	readOnly = false,
) {
	sanitizeAwarenessUpdate(
		{
			connection,
			context: { ...context, userId, readOnly },
			documentName: "project/p/deck.md",
			socketId,
			states,
			removedClients,
		},
		now,
	);
	return { states, removedClients };
}

describe("awareness sanitizing", () => {
	afterEach(() => forgetAwarenessClients("project/p/deck.md"));

	test("rewrites identity from the session and restricts colors", () => {
		const { states } = update(
			"s1",
			new Map([
				[
					1,
					{
						user: {
							id: "owner",
							name: 42,
							image: "https://evil.example/x",
							color: "red;background:url(https://evil.example)",
							colorLight: "#abcdef",
						},
					},
				],
			]),
		);
		deepEqual(states.get(1)?.user, {
			id: "user-1",
			name: "Ada",
			image: "https://example.com/a.png",
			color: "#0ea5e9",
			colorLight: "#abcdef",
		});
	});

	test("clamps future presentation timestamps and pins the presenter id", () => {
		const { states } = update(
			"s1",
			new Map([
				[
					1,
					{
						presentation: {
							updatedAt: 2 ** 53,
							viewUpdatedAt: 1e300,
							blankedUpdatedAt: Number.MAX_VALUE,
							demoUpdatedAt: Number.NaN,
							userId: "owner",
						},
					},
				],
			]),
		);
		const presentation = states.get(1)?.presentation as Record<string, unknown>;
		equal(presentation.userId, "user-1");
		for (const key of ["updatedAt", "viewUpdatedAt", "blankedUpdatedAt"]) {
			equal(presentation[key], now + MAX_PRESENTATION_CLOCK_SKEW_MS, key);
		}
		equal(presentation.demoUpdatedAt, undefined);
	});

	test("keeps presentation views displayable", () => {
		const { states } = update(
			"s1",
			new Map([
				[
					1,
					{
						presentation: {
							updatedAt: now,
							slideIndex: 1e300,
							zoom: 0.0001,
							zoomOriginX: -1e6,
							zoomOriginY: Number.NaN,
							laserXPercent: 1e6,
							laserYPercent: -50,
						},
					},
				],
				[2, { presentation: { updatedAt: now, slideIndex: -3.5, zoom: 1e6 } }],
			]),
		);
		deepEqual(states.get(1)?.presentation, {
			updatedAt: now,
			userId: "user-1",
			slideIndex: 100_000,
			zoom: 1,
			zoomOriginX: 0,
			zoomOriginY: 50,
			laserXPercent: 100,
			laserYPercent: -1,
		});
		const second = states.get(2)?.presentation as Record<string, unknown>;
		equal(second.slideIndex, 0);
		equal(second.zoom, 4);
	});

	test("keeps read-only collaborators from driving presentations", () => {
		const { states } = update(
			"s1",
			new Map([[1, { user: {}, presentation: { updatedAt: now, slideIndex: 4 } }]]),
			new Set(),
			"viewer",
			true,
		);
		equal(states.size, 1);
		const state = states.get(1)!;
		ok(!("presentation" in state));
		equal((state.user as Record<string, unknown>).id, "viewer");
	});

	test("keeps timestamps from clocks that run a little fast", () => {
		const fast = now + 60_000;
		const { states } = update(
			"s1",
			new Map([[1, { presentation: { updatedAt: fast, viewUpdatedAt: fast } }]]),
		);
		const presentation = states.get(1)?.presentation as Record<string, unknown>;
		equal(presentation.updatedAt, fast);
		equal(presentation.viewUpdatedAt, fast);
	});

	test("lets the same user take a client over after reconnecting", () => {
		update("old-socket", new Map([[9, { user: {} }]]));
		equal(update("new-socket", new Map([[9, { user: {} }]])).states.size, 1);
		releaseAwarenessClients("project/p/deck.md", "old-socket");
		equal(update("new-socket", new Map([[9, {}]])).states.size, 1);
	});

	test("keeps other connections from overwriting or removing a client", () => {
		update("victim", new Map([[7, { user: { color: "#fff" } }]]));
		const { states, removedClients } = update(
			"attacker",
			new Map([[7, { user: { color: "#000" } }]]),
			new Set([7]),
			"user-2",
		);
		equal(states.size, 0);
		equal(removedClients.size, 0);

		// The client stays bound to its user after the victim disconnects, until the document unloads.
		releaseAwarenessClients("project/p/deck.md", "victim");
		equal(update("attacker", new Map([[7, {}]]), new Set(), "user-2").states.size, 0);
		equal(update("victim-reconnected", new Map([[7, {}]])).states.size, 1);

		forgetAwarenessClients("project/p/deck.md");
		equal(update("attacker", new Map([[7, {}]]), new Set(), "user-2").states.size, 1);
	});

	test("forgets the oldest disconnected clients of a user beyond a limit", () => {
		update("other-user", new Map([[1, {}]]), new Set(), "user-2");
		releaseAwarenessClients("project/p/deck.md", "other-user");
		for (let clientId = 100; clientId < 120; clientId++) {
			update(`socket-${clientId}`, new Map([[clientId, {}]]));
			releaseAwarenessClients("project/p/deck.md", `socket-${clientId}`);
		}

		const claim = (clientId: number) =>
			update("attacker", new Map([[clientId, {}]]), new Set(), "user-3").states.size;
		equal(claim(100), 1);
		equal(claim(104), 0);
		equal(claim(119), 0);
		// Another user's reservations are unaffected.
		equal(claim(1), 0);
	});

	test("limits clients per connection and state size", () => {
		const many = new Map<number, Record<string, unknown>>();
		for (let clientId = 100; clientId < 110; clientId++) {
			many.set(clientId, {});
		}
		equal(update("s2", many).states.size, 4);

		const large = update("s3", new Map([[200, { blob: "x".repeat(20_000) }]]));
		equal(large.states.size, 0);
	});
});
