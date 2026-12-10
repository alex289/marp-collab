import { upgradeWebSocket } from "@hono/node-server";
import {
	CollabAccessDenials,
	collabServer,
	type CollabConnectionContext,
} from "../../collab/hocuspocus.ts";
import {
	attachCollabHeartbeat,
	isHocuspocusPongMessage,
	type CollabHeartbeat,
} from "../../collab/heartbeat.ts";
import { Hono } from "hono";
import type { HonoVariables } from "../../types.ts";
import { logger } from "../../helpers/logger.ts";

const app = new Hono<{ Variables: HonoVariables }>();

/** WebSocket close code for a message that violates the server's policy (RFC 6455). */
export const POLICY_VIOLATION_CLOSE_CODE = 1008;

/** Returns the bytes of a binary frame, or null for any other frame; the collab protocol is binary only. */
export function binaryFrameData(data: unknown): Uint8Array | null {
	if (data instanceof ArrayBuffer) {
		return new Uint8Array(data);
	}
	if (data instanceof Uint8Array) {
		return data;
	}
	return null;
}

app.get(
	"",
	upgradeWebSocket(
		(c) => {
			let clientConnection: ReturnType<typeof collabServer.handleConnection> | undefined;
			let heartbeat: CollabHeartbeat | undefined;
			let closing = false;
			return {
				onOpen(_evt, ws) {
					if (!ws.raw) {
						throw new Error("WebSocket upgrade failed, raw WebSocket not available");
					}
					ws.binaryType = "arraybuffer";
					const context: CollabConnectionContext = {
						accessDenials: new CollabAccessDenials(() => {
							closing = true;
							ws.close(POLICY_VIOLATION_CLOSE_CODE, "Too many denied documents");
						}),
					};
					clientConnection = collabServer.handleConnection(ws.raw, c.req.raw, context);
					heartbeat = attachCollabHeartbeat(ws.raw, clientConnection);
				},
				onMessage(evt, ws) {
					if (closing) {
						return;
					}
					const uint8ArrayData = binaryFrameData(evt.data);
					if (!uint8ArrayData) {
						closing = true;
						ws.close(POLICY_VIOLATION_CLOSE_CODE, "Binary messages only");
						return;
					}
					if (isHocuspocusPongMessage(uint8ArrayData)) {
						heartbeat?.recordPong();
						return;
					}
					heartbeat?.recordMessage();
					clientConnection?.handleMessage(uint8ArrayData);
				},
				onClose() {
					heartbeat?.stop();
					heartbeat = undefined;
					clientConnection?.handleClose();
				},
			};
		},
		{ onError: (err) => logger.error(err, "collab websocket handler failed") },
	),
);

export default app;
