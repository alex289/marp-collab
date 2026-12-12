import { findEndedSessionIds } from "../db/models/session.ts";
import { logger } from "../helpers/logger.ts";
import { closeSessionConnections, getConnectedSessionIds } from "./connections.ts";

export const COLLAB_SESSION_SWEEP_INTERVAL_MS = 60_000;

export function sweepEndedSessions(): number {
	const sessionIds = getConnectedSessionIds();
	if (sessionIds.size === 0) {
		return 0;
	}
	return closeSessionConnections(findEndedSessionIds(sessionIds));
}

/** Catches sessions that end without the delete hook, e.g. by expiry or a cascading user delete. */
export function startCollabSessionSweep(intervalMs = COLLAB_SESSION_SWEEP_INTERVAL_MS): () => void {
	const timer = setInterval(() => {
		try {
			const closed = sweepEndedSessions();
			if (closed > 0) {
				logger.info({ closed }, "closed collab connections of ended sessions");
			}
		} catch (error) {
			logger.error({ err: error }, "collab session sweep failed");
		}
	}, intervalMs);
	timer.unref();

	return () => clearInterval(timer);
}
