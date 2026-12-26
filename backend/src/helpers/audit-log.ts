import { logger, toSingleLine } from "./logger.ts";

export type AuditEventName =
	| "auth.user.created"
	| "auth.session.created"
	| "auth.session.revoked"
	| "auth.session.expired"
	| "auth.failed"
	| "auth.rate_limited"
	| "project.created"
	| "project.imported"
	| "project.deleted"
	| "project.collaborator.added"
	| "project.collaborator.updated"
	| "project.collaborator.removed"
	| "project.git.connected"
	| "project.git.updated"
	| "project.git.disconnected"
	| "admin.user.role_changed"
	| "admin.user.deleted"
	| "admin.project.transferred"
	| "mcp.consent.granted"
	| "mcp.consent.denied"
	| "mcp.access_denied"
	| "collab.access_denied_limit";

export type AuditEvent = {
	event: AuditEventName;
	outcome: "success" | "failure";
	actorUserId?: string;
	targetType?: "user" | "session" | "project" | "oauth_client";
	targetId?: string;
	ip?: string;
	/** Never pass credentials, tokens, cookies or unfiltered URLs here; values are logged as is. */
	detail?: Record<string, string | number | boolean | undefined>;
};

const REVOCATIONS: ReadonlySet<AuditEventName> = new Set([
	"auth.session.revoked",
	"project.collaborator.removed",
	"admin.user.deleted",
]);
const MAX_VALUE_LENGTH = 512;

function cleanFields(fields: Record<string, unknown>): Record<string, unknown> {
	return Object.fromEntries(
		Object.entries(fields)
			.filter(([, value]) => value !== undefined)
			.map(([key, value]) => [
				key,
				typeof value === "string" ? toSingleLine(value.slice(0, MAX_VALUE_LENGTH)) : value,
			]),
	);
}

export function auditLog({ detail, ...event }: AuditEvent): void {
	const level = event.outcome === "failure" || REVOCATIONS.has(event.event) ? "warn" : "info";
	logger[level](
		{ audit: true, ...cleanFields(event), ...(detail && { detail: cleanFields(detail) }) },
		event.event,
	);
}

/** Keeps only what identifies the remote: a URL can carry credentials in its user info or query. */
export function urlWithoutCredentials(value: string): string {
	const url = URL.parse(value);
	return url ? `${url.protocol}//${url.host}${url.pathname}` : "invalid-url";
}

/** Error codes can come from request parameters, so anything that is not a plain code is dropped. */
export function errorCode(value: unknown): string | undefined {
	return typeof value === "string" && /^[\w.-]{1,64}$/.test(value) ? value : undefined;
}

/**
 * Returns a check that is true when a key was already seen within the window, so that a client
 * repeating a rejected request cannot flood the log.
 */
export function createRepeatFilter(windowMs = 60_000, maxKeys = 10_000) {
	const lastReported = new Map<string, number>();
	return (key: string, now = Date.now()): boolean => {
		const previous = lastReported.get(key);
		if (previous !== undefined && now - previous < windowMs) {
			return true;
		}
		// Reinserting keeps the map ordered by age, so the first key is always the oldest.
		lastReported.delete(key);
		lastReported.set(key, now);
		if (lastReported.size > maxKeys) {
			lastReported.delete(lastReported.keys().next().value!);
		}
		return false;
	};
}
