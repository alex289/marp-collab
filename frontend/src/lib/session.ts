import { type authClient, clearSessionCache, getCachedSession } from "./auth-client";

type Session = typeof authClient.$Infer.Session;

let lastSession: Session | null = null;

/** Every navigation checks the session, so a failed request must not end one that was valid. */
export async function loadSession(): Promise<Session | null> {
	try {
		const { data, error } = await getCachedSession();
		if (!error || error.status === 401 || error.status === 403) {
			lastSession = data;
		}
	} catch (error) {
		if (!lastSession) {
			throw error;
		}
	}
	return lastSession;
}

/** Call on logout, or a failed request right after it would bring the old session back. */
export function forgetSession(): void {
	lastSession = null;
	clearSessionCache({ clearCovers: true });
}
