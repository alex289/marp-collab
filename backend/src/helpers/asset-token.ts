import { createHmac, timingSafeEqual } from "node:crypto";

export const ASSET_TOKEN_TTL_SECONDS = 30 * 60;

let cachedSecret: string | null = null;

function getSecret(): string {
	if (cachedSecret) {
		return cachedSecret;
	}

	const rawSecret = process.env.AUTH_SECRET;
	if (!rawSecret) {
		throw new Error("AUTH_SECRET is not set");
	}

	const derivedSecret = createHmac("sha256", rawSecret)
		.update("marp-collab-asset-token")
		.digest("base64url");

	cachedSecret = derivedSecret;
	return derivedSecret;
}

function sign(payload: string): string {
	return createHmac("sha256", getSecret()).update(payload).digest("base64url");
}

/**
 * Keep tokenized asset URLs stable within a TTL window so browsers can reuse cached assets.
 * Rounding up gives each token a lifetime of one to two TTLs.
 */
function quantizedExpiry(ttlSeconds: number): number {
	const now = Date.now();
	const ttlMs = ttlSeconds * 1000;
	if (ttlMs <= 0) {
		return now + ttlMs;
	}

	return Math.ceil((now + ttlMs) / ttlMs) * ttlMs;
}

/**
 * Signs a short-lived, read-only, project-scoped token for loading project
 * assets (images, fonts, theme CSS) from contexts that can't send the
 * session cookie, e.g. the sandboxed presentation/preview iframes. The token
 * names its user so that access is re-checked on every use and ends as soon
 * as the user is removed from the project.
 */
export function signAssetToken(
	projectId: string,
	userId: string,
	ttlSeconds = ASSET_TOKEN_TTL_SECONDS,
): string {
	const payload = JSON.stringify({ projectId, userId, expires: quantizedExpiry(ttlSeconds) });
	const encodedPayload = Buffer.from(payload).toString("base64url");
	return `${encodedPayload}.${sign(payload)}`;
}

/** Returns the user the token was issued to, or null when it is invalid for this project. */
export function verifyAssetToken(token: string, projectId: string): string | null {
	try {
		const dotIndex = token.lastIndexOf(".");
		if (dotIndex === -1) {
			return null;
		}
		const encodedPayload = token.slice(0, dotIndex);
		const signature = token.slice(dotIndex + 1);

		const payload = Buffer.from(encodedPayload, "base64url").toString();

		const expectedSignature = Buffer.from(sign(payload));
		const actualSignature = Buffer.from(signature);
		if (
			expectedSignature.length !== actualSignature.length ||
			!timingSafeEqual(expectedSignature, actualSignature)
		) {
			return null;
		}

		const parsed = JSON.parse(payload) as {
			projectId?: unknown;
			userId?: unknown;
			expires?: unknown;
		};
		return parsed.projectId === projectId &&
			typeof parsed.userId === "string" &&
			parsed.userId.length > 0 &&
			typeof parsed.expires === "number" &&
			parsed.expires > Date.now()
			? parsed.userId
			: null;
	} catch {
		return null;
	}
}
