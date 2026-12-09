import { MessageType } from "@hocuspocus/server";

export const COLLAB_HEARTBEAT_INTERVAL_MS = 20_000;

const APP_PING_MESSAGE = new Uint8Array([MessageType.Ping]);

type BasicHeartbeatSocket = {
	readyState: number;
	OPEN?: number;
	send(data: Uint8Array): void;
	close(code?: number, reason?: string): void;
};

type PingCapableSocket = BasicHeartbeatSocket & {
	ping?: () => void;
	terminate?: () => void;
	on?: (event: string, listener: () => void) => void;
	off?: (event: string, listener: () => void) => void;
};

type TouchableConnection = {
	touch(): void;
};

export type CollabHeartbeat = {
	recordMessage(): void;
	recordPong(): void;
	stop(): void;
};

export function isHocuspocusPongMessage(data: Uint8Array): boolean {
	return data.length === 1 && data[0] === MessageType.Pong;
}

/**
 * Keeps collab sockets alive across proxies and browser timer throttling while
 * still terminating half-open connections that stop answering pings.
 */
export function attachCollabHeartbeat(
	socket: BasicHeartbeatSocket,
	connection: TouchableConnection,
	intervalMs = COLLAB_HEARTBEAT_INTERVAL_MS,
): CollabHeartbeat {
	const pingSocket = socket as PingCapableSocket;
	const openReadyState = socket.OPEN ?? 1;
	let awaitingPong = false;
	let hasClientMessage = false;
	let stopped = false;

	const handlePong = () => {
		awaitingPong = false;
		connection.touch();
	};

	if (typeof pingSocket.on === "function") {
		pingSocket.on("pong", handlePong);
	}

	const stop = () => {
		if (stopped) {
			return;
		}
		stopped = true;
		clearInterval(timer);
		if (typeof pingSocket.off === "function") {
			pingSocket.off("pong", handlePong);
		}
	};

	const tick = () => {
		if (stopped || socket.readyState !== openReadyState) {
			stop();
			return;
		}

		if (awaitingPong) {
			stop();
			if (typeof pingSocket.terminate === "function") {
				pingSocket.terminate();
			} else {
				socket.close(4408, "Connection timeout");
			}
			return;
		}

		const canSendProtocolPing = typeof pingSocket.ping === "function";
		if (!canSendProtocolPing && !hasClientMessage) {
			return;
		}

		awaitingPong = true;
		try {
			if (canSendProtocolPing) {
				pingSocket.ping?.();
			}
			// Send Hocuspocus's application-level ping only after the client has started its handshake
			// so providers refresh lastMessageReceived even when browser awareness intervals are throttled.
			if (hasClientMessage) {
				socket.send(APP_PING_MESSAGE);
			}
		} catch {
			stop();
		}
	};

	const timer = setInterval(tick, intervalMs);
	timer.unref?.();

	return {
		recordMessage() {
			awaitingPong = false;
			hasClientMessage = true;
		},
		recordPong() {
			awaitingPong = false;
			connection.touch();
		},
		stop,
	};
}
