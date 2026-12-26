import { createAuthClient } from "better-auth/react";
import { inferAdditionalFields, lastLoginMethodClient } from "better-auth/client/plugins";
import { oauthProviderClient } from "@better-auth/oauth-provider/client";
import { clearPresentationCoverCache } from "@/components/presentation-cover";

export const authClient = createAuthClient({
	basePath: "/api/v1/auth",
	plugins: [
		oauthProviderClient(),
		inferAdditionalFields({ user: { role: { type: "string", input: false } } }),
		lastLoginMethodClient({ cookieName: "marp-collab.last_used_login_method" }),
	],
});

export const { useSession } = authClient;

type SessionResponse = Awaited<ReturnType<typeof authClient.getSession>>;

const SESSION_CACHE_TTL_MS = 5_000;
let cachedSession: { value: SessionResponse; expiresAt: number } | null = null;
let inFlightSession: Promise<SessionResponse> | null = null;
let sessionGeneration = 0;

export function clearSessionCache(options?: { clearCovers?: boolean }) {
	sessionGeneration += 1;
	cachedSession = null;
	inFlightSession = null;
	if (options?.clearCovers) {
		clearPresentationCoverCache();
	}
}

async function fetchSession(generation: number): Promise<SessionResponse> {
	try {
		const result = await authClient.getSession();
		if (generation === sessionGeneration) {
			if (result.data) {
				cachedSession = { value: result, expiresAt: Date.now() + SESSION_CACHE_TTL_MS };
			} else {
				cachedSession = null;
			}
		}
		return result;
	} finally {
		if (generation === sessionGeneration) {
			inFlightSession = null;
		}
	}
}

/** Deduplicates concurrent `getSession` calls and briefly caches active sessions across route preloads. */
export async function getCachedSession(): Promise<SessionResponse> {
	const now = Date.now();
	if (cachedSession && cachedSession.expiresAt > now) {
		return cachedSession.value;
	}
	if (!inFlightSession) {
		inFlightSession = fetchSession(sessionGeneration);
	}
	return await inFlightSession;
}

export const signOut: typeof authClient.signOut = async (...args) => {
	clearSessionCache();
	let succeeded = false;
	try {
		const result = await authClient.signOut(...args);
		succeeded = !(result && "error" in result && result.error);
		return result;
	} finally {
		clearSessionCache({ clearCovers: succeeded });
	}
};
