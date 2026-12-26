import { parseProjectDocumentName } from "../../../shared/collaboration.ts";

type ClosableConnection = {
	close(): void;
};

type DocumentConnection = {
	documentName: string;
	projectId: string;
	connection: ClosableConnection;
};

type SocketConnections = {
	userId: string;
	sessionId: string;
	documents: DocumentConnection[];
};

const connectionsBySocketId = new Map<string, SocketConnections>();

export function registerProjectConnection({
	socketId,
	documentName,
	userId,
	sessionId,
	connection,
}: {
	socketId: string;
	documentName: string;
	userId: string;
	sessionId: string;
	connection: ClosableConnection;
}): () => void {
	const projectId = parseProjectDocumentName(documentName)?.projectId;
	if (!projectId) {
		return () => undefined;
	}

	const document = { documentName, projectId, connection };
	const existing = connectionsBySocketId.get(socketId);
	if (existing) {
		existing.documents.push(document);
	} else {
		connectionsBySocketId.set(socketId, { userId, sessionId, documents: [document] });
	}

	// Remove by identity: a socket can hold the same document twice.
	return () => {
		const socket = connectionsBySocketId.get(socketId);
		const index = socket?.documents.indexOf(document) ?? -1;
		if (!socket || index === -1) {
			return;
		}
		socket.documents.splice(index, 1);
		if (socket.documents.length === 0) {
			connectionsBySocketId.delete(socketId);
		}
	};
}

export function unregisterProjectConnection(socketId: string, documentName?: string) {
	if (!documentName) {
		connectionsBySocketId.delete(socketId);
		return;
	}

	const socket = connectionsBySocketId.get(socketId);
	const index = socket?.documents.findIndex((document) => document.documentName === documentName);
	if (!socket || index === undefined || index === -1) {
		return;
	}

	socket.documents.splice(index, 1);
	if (socket.documents.length === 0) {
		connectionsBySocketId.delete(socketId);
	}
}

function closeSockets(matches: (socket: SocketConnections) => boolean): number {
	const socketsToClose: Array<[string, SocketConnections]> = [];

	for (const entry of connectionsBySocketId) {
		if (matches(entry[1])) {
			socketsToClose.push(entry);
		}
	}

	for (const [socketId, socket] of socketsToClose) {
		connectionsBySocketId.delete(socketId);
		// Close every connection, not just the socket, so each one stops accepting updates.
		for (const connection of new Set(socket.documents.map((document) => document.connection))) {
			connection.close();
		}
	}

	return socketsToClose.length;
}

export function closeProjectCollaboratorConnections(projectId: string, userId: string): number {
	return closeSockets(
		(socket) =>
			socket.userId === userId &&
			socket.documents.some((document) => document.projectId === projectId),
	);
}

export function closeUserConnections(userId: string): number {
	return closeSockets((socket) => socket.userId === userId);
}

export function closeSessionConnections(sessionIds: Iterable<string>): number {
	const ended = new Set(sessionIds);
	if (ended.size === 0) {
		return 0;
	}
	return closeSockets((socket) => ended.has(socket.sessionId));
}

export function getConnectedSessionIds(): Set<string> {
	const sessionIds = new Set<string>();
	for (const socket of connectionsBySocketId.values()) {
		sessionIds.add(socket.sessionId);
	}
	return sessionIds;
}
