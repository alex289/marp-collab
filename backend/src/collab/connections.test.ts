import { describe, test } from "node:test";
import { deepEqual, equal } from "node:assert/strict";
import {
	closeProjectCollaboratorConnections,
	closeSessionConnections,
	getConnectedSessionIds,
	registerProjectConnection,
	unregisterProjectConnection,
} from "./connections.ts";

const createConnection = () => {
	let closeCalls = 0;

	return {
		connection: {
			close() {
				closeCalls += 1;
			},
		},
		get closeCalls() {
			return closeCalls;
		},
	};
};

describe("collab connection registry", () => {
	test("keeps the open copy of a document that is open twice on one socket", () => {
		const first = createConnection();
		const second = createConnection();
		const documentName = "project/dup-proj/presentation.md";
		registerProjectConnection({
			socketId: "dup-socket",
			documentName,
			userId: "dup-user",
			sessionId: "dup-session",
			connection: first.connection,
		});
		const unregisterSecond = registerProjectConnection({
			socketId: "dup-socket",
			documentName,
			userId: "dup-user",
			sessionId: "dup-session",
			connection: second.connection,
		});

		unregisterSecond();
		equal(closeSessionConnections(["dup-session"]), 1);
		equal(first.closeCalls, 1);
		equal(second.closeCalls, 0);
	});

	test("closes only the removed collaborator's connections for the project", () => {
		const removedProjectConnection = createConnection();
		const removedProjectConnectionTwo = createConnection();
		const removedOtherProjectConnection = createConnection();
		const otherUserConnection = createConnection();

		registerProjectConnection({
			socketId: "socket-1",
			documentName: "project/project-1/presentation.md",
			userId: "user-1",
			sessionId: "user-1-session",
			connection: removedProjectConnection.connection,
		});
		registerProjectConnection({
			socketId: "socket-2",
			documentName: "project/project-1/notes.md",
			userId: "user-1",
			sessionId: "user-1-session",
			connection: removedProjectConnectionTwo.connection,
		});
		registerProjectConnection({
			socketId: "socket-3",
			documentName: "project/project-2/presentation.md",
			userId: "user-1",
			sessionId: "user-1-session",
			connection: removedOtherProjectConnection.connection,
		});
		registerProjectConnection({
			socketId: "socket-4",
			documentName: "project/project-1/presentation.md",
			userId: "user-2",
			sessionId: "user-2-session",
			connection: otherUserConnection.connection,
		});

		equal(closeProjectCollaboratorConnections("project-1", "user-1"), 2);
		equal(removedProjectConnection.closeCalls, 1);
		equal(removedProjectConnectionTwo.closeCalls, 1);
		equal(removedOtherProjectConnection.closeCalls, 0);
		equal(otherUserConnection.closeCalls, 0);

		equal(closeProjectCollaboratorConnections("project-1", "user-1"), 0);

		unregisterProjectConnection("socket-3");
		unregisterProjectConnection("socket-4");
	});

	test("closes a socket when any registered document belongs to the removed project", () => {
		const connection = createConnection();

		registerProjectConnection({
			socketId: "socket-5",
			documentName: "project/project-1/presentation.md",
			userId: "user-1",
			sessionId: "user-1-session",
			connection: connection.connection,
		});
		registerProjectConnection({
			socketId: "socket-5",
			documentName: "project/project-2/presentation.md",
			userId: "user-1",
			sessionId: "user-1-session",
			connection: connection.connection,
		});

		equal(closeProjectCollaboratorConnections("project-1", "user-1"), 1);
		equal(connection.closeCalls, 1);
	});

	test("ref-counting: two registrations for the same socket+project require two unregisters", () => {
		const connection = createConnection();

		registerProjectConnection({
			socketId: "rc-socket-1",
			documentName: "project/rc-proj/presentation.md",
			userId: "rc-user",
			sessionId: "rc-user-session",
			connection: connection.connection,
		});
		registerProjectConnection({
			socketId: "rc-socket-1",
			documentName: "project/rc-proj/notes.md",
			userId: "rc-user",
			sessionId: "rc-user-session",
			connection: connection.connection,
		});

		unregisterProjectConnection("rc-socket-1", "project/rc-proj/presentation.md");
		equal(closeProjectCollaboratorConnections("rc-proj", "rc-user"), 1);
		equal(connection.closeCalls, 1);
	});

	test("unregisterProjectConnection without documentName removes the socket entirely", () => {
		const connection = createConnection();

		registerProjectConnection({
			socketId: "rc-socket-2",
			documentName: "project/rc-proj-2/presentation.md",
			userId: "rc-user-2",
			sessionId: "rc-user-2-session",
			connection: connection.connection,
		});

		unregisterProjectConnection("rc-socket-2");

		equal(closeProjectCollaboratorConnections("rc-proj-2", "rc-user-2"), 0);
		equal(connection.closeCalls, 0);
	});

	test("registerProjectConnection ignores invalid documentName (no project/ prefix)", () => {
		const connection = createConnection();

		registerProjectConnection({
			socketId: "rc-socket-3",
			documentName: "invalid-name",
			userId: "rc-user-3",
			sessionId: "rc-user-3-session",
			connection: connection.connection,
		});

		equal(closeProjectCollaboratorConnections("invalid-name", "rc-user-3"), 0);
		equal(connection.closeCalls, 0);
	});

	test("closes every document connection of an ended session", () => {
		const presence = createConnection();
		const deck = createConnection();
		const otherSession = createConnection();

		registerProjectConnection({
			socketId: "session-socket-1",
			documentName: "project/session-proj/presence",
			userId: "session-user",
			sessionId: "session-ended",
			connection: presence.connection,
		});
		registerProjectConnection({
			socketId: "session-socket-1",
			documentName: "project/session-proj/deck.md",
			userId: "session-user",
			sessionId: "session-ended",
			connection: deck.connection,
		});
		registerProjectConnection({
			socketId: "session-socket-2",
			documentName: "project/session-proj/deck.md",
			userId: "session-user",
			sessionId: "session-active",
			connection: otherSession.connection,
		});

		deepEqual(getConnectedSessionIds(), new Set(["session-ended", "session-active"]));
		equal(closeSessionConnections(["session-ended"]), 1);
		equal(presence.closeCalls, 1);
		equal(deck.closeCalls, 1);
		equal(otherSession.closeCalls, 0);
		deepEqual(getConnectedSessionIds(), new Set(["session-active"]));

		unregisterProjectConnection("session-socket-2");
	});

	test("unregisterProjectConnection is a no-op for an unknown socket id", () => {
		unregisterProjectConnection("nonexistent-socket", "project/any-proj/file.md");
		unregisterProjectConnection("nonexistent-socket");
	});
});
