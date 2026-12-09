import { upgradeWebSocket } from "@hono/node-server";
import { collabServer } from "../../collab/hocuspocus.ts";
import {
	attachCollabHeartbeat,
	isHocuspocusPongMessage,
	type CollabHeartbeat,
} from "../../collab/heartbeat.ts";
import { Hono } from "hono";
import type { HonoVariables } from "../../types.ts";
import { logger } from "../../helpers/logger.ts";

const app = new Hono<{ Variables: HonoVariables }>();

app.get(
	"",
	upgradeWebSocket(
		(c) => {
			let clientConnection: ReturnType<typeof collabServer.handleConnection> | undefined;
			let heartbeat: CollabHeartbeat | undefined;
			return {
				onOpen(_evt, ws) {
					if (!ws.raw) {
						throw new Error("WebSocket upgrade failed, raw WebSocket not available");
					}
					ws.binaryType = "arraybuffer";
					clientConnection = collabServer.handleConnection(ws.raw, c.req.raw, {});
					heartbeat = attachCollabHeartbeat(ws.raw, clientConnection);
				},
				onMessage(evt) {
					let uint8ArrayData: Uint8Array;
					if (typeof evt.data === "string") {
						uint8ArrayData = new TextEncoder().encode(evt.data);
					} else if (evt.data instanceof ArrayBuffer) {
						uint8ArrayData = new Uint8Array(evt.data);
					} else if (evt.data instanceof Uint8Array) {
						uint8ArrayData = evt.data;
					} else {
						throw new Error(`Unsupported WebSocket message data type: ${typeof evt.data}`);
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
