import { describe, test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { releaseAwarenessClients, sanitizeAwarenessUpdate } from "./awareness.ts";

const context = { userId: "user-1", userName: "Ada", userImage: "https://example.com/a.png" };
const connection = {} as never;
const now = 1_000_000;

function update(
	socketId: string,
	states: Map<number, Record<string, unknown>>,
	removedClients = new Set<number>(),
	userId = context.userId,
) {
	sanitizeAwarenessUpdate(
		{
			connection,
			context: { ...context, userId },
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
		releaseAwarenessClients("project/p/deck.md", "s1");
	});

	test("clamps future presentation timestamps and pins the presenter id", () => {
		const { states } = update(
			"s1",
			new Map([
				[
					1,
					{
						presentation: {
							updatedAt: Number.MAX_SAFE_INTEGER,
							viewUpdatedAt: 1e300,
							blankedUpdatedAt: Number.MAX_VALUE,
							userId: "owner",
						},
					},
				],
			]),
		);
		const presentation = states.get(1)?.presentation as Record<string, unknown>;
		equal(presentation.userId, "user-1");
		for (const key of ["updatedAt", "viewUpdatedAt", "blankedUpdatedAt"]) {
			ok((presentation[key] as number) <= now + 5_000, key);
		}
		ok(!("demoUpdatedAt" in presentation));
		releaseAwarenessClients("project/p/deck.md", "s1");
	});

	test("lets the same user take a client over after reconnecting", () => {
		update("old-socket", new Map([[9, { user: {} }]]));
		equal(update("new-socket", new Map([[9, { user: {} }]])).states.size, 1);
		releaseAwarenessClients("project/p/deck.md", "old-socket");
		equal(update("new-socket", new Map([[9, {}]])).states.size, 1);
		releaseAwarenessClients("project/p/deck.md", "new-socket");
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

		releaseAwarenessClients("project/p/deck.md", "victim");
		equal(update("attacker", new Map([[7, {}]]), new Set(), "user-2").states.size, 1);
		releaseAwarenessClients("project/p/deck.md", "attacker");
	});

	test("limits clients per connection and state size", () => {
		const many = new Map<number, Record<string, unknown>>();
		for (let clientId = 100; clientId < 110; clientId++) {
			many.set(clientId, {});
		}
		equal(update("s2", many).states.size, 4);
		releaseAwarenessClients("project/p/deck.md", "s2");

		const large = update("s3", new Map([[200, { blob: "x".repeat(20_000) }]]));
		equal(large.states.size, 0);
		releaseAwarenessClients("project/p/deck.md", "s3");
	});
});
