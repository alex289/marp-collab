import type { AuthSession } from "./auth.ts";

export type HonoVariables = {
	user: AuthSession["user"] | null;
	session: AuthSession["session"] | null;
	// Sandboxed iframes authenticate with a short-lived asset token instead of a session.
	assetTokenProjectId?: string;
	/** The user the asset token was issued to; project access is re-checked for them. */
	assetTokenUserId?: string;
};
