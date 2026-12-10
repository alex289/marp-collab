import { findEndedSessionIds } from "../db/models/session.ts";
import { logger } from "../helpers/logger.ts";
import { closeSessionConnections, getConnectedSessionIds } from "./connections.ts";

export const COLLAB_SESSION_SWEEP_INTERVAL_MS = 60_000;

/**
 * Closes collab connections whose session has ended.
 */
export function sweepEndedSessions(): number {
	const sessionIds = getConnectedSessionIds();
	if (sessionIds.size === 0) {
		return 0;
	}
	return closeSessionConnections(findEndedSessionIds(sessionIds));
}

/**
 * Sign-out and revocation close connections right away through the session delete hook. Sessions
 * can also expire, or be removed without that hook (for example by a cascading user delete), so
 * re-check the sessions of open connections periodically.
 */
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
