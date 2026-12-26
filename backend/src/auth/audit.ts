import { getIP } from "better-auth/api";
import { auditLog, createRepeatFilter, errorCode } from "../helpers/audit-log.ts";
import { loadAuthIpAddressConfig } from "./config.ts";

export const AUTH_BASE_PATH = "/api/v1/auth";

/** Resolves the client IP the way Better Auth does for sessions and rate limits. */
export function clientIp(headers: Headers | undefined): string | undefined {
	return headers
		? (getIP(headers, { advanced: { ipAddress: loadAuthIpAddressConfig() } }) ?? undefined)
		: undefined;
}

type SessionRecord = {
	id: string;
	userId: string;
	expiresAt: Date;
	ipAddress?: string | null;
};
type HookContext = { headers?: Headers } | null;

export function auditUserCreated(user: { id: string }, context: HookContext): void {
	auditLog({
		event: "auth.user.created",
		outcome: "success",
		actorUserId: user.id,
		targetType: "user",
		targetId: user.id,
		ip: clientIp(context?.headers),
	});
}

export function auditSessionCreated(session: SessionRecord): void {
	auditLog({
		event: "auth.session.created",
		outcome: "success",
		actorUserId: session.userId,
		targetType: "session",
		targetId: session.id,
		ip: session.ipAddress || undefined,
	});
}

export function auditSessionDeleted(session: SessionRecord, context: HookContext): void {
	// Better Auth also deletes sessions it finds expired, which nobody revoked.
	const expired = new Date(session.expiresAt).getTime() <= Date.now();
	auditLog({
		event: expired ? "auth.session.expired" : "auth.session.revoked",
		outcome: "success",
		actorUserId: session.userId,
		targetType: "session",
		targetId: session.id,
		ip: clientIp(context?.headers),
	});
}

type ConsentContext = {
	path?: string;
	body?: { accept?: unknown; oauth_query?: unknown };
	headers?: Headers;
	context: { returned?: unknown; session: { user: { id: string } } | null };
};

function returnedRedirect(returned: unknown): URL | null {
	const url = (returned as { url?: unknown } | null | undefined)?.url;
	return typeof url === "string" ? URL.parse(url, "http://localhost") : null;
}

export function auditConsent({ path, body, headers, context }: ConsentContext): void {
	if (path !== "/oauth2/consent" || typeof body?.oauth_query !== "string") {
		return;
	}
	const redirect = returnedRedirect(context.returned);
	const granted = body.accept === true;
	// Accepting can also lead to another login; access is granted only once a code is issued.
	if (!redirect || (granted && !redirect.searchParams.has("code"))) {
		return;
	}
	const query = new URLSearchParams(body.oauth_query);
	auditLog({
		event: granted ? "mcp.consent.granted" : "mcp.consent.denied",
		outcome: granted ? "success" : "failure",
		actorUserId: context.session?.user.id,
		targetType: "oauth_client",
		targetId: query.get("client_id") ?? undefined,
		ip: clientIp(headers),
		detail: { scope: query.get("scope") ?? undefined },
	});
}

async function responseErrorCode(response: Response): Promise<string | undefined> {
	try {
		const body = (await response.clone().json()) as { code?: unknown; error?: unknown } | null;
		return errorCode(body?.code) ?? errorCode(body?.error);
	} catch {
		return undefined;
	}
}

/**
 * OAuth callbacks report every failure as a redirect with an `error` parameter. A POST callback only
 * redirects to the GET one with the provider's parameters, so it is not a result yet.
 */
function callbackFailure(request: Request, path: string, response: Response): string | undefined {
	const location = response.headers.get("location");
	if (request.method !== "GET" || !path.startsWith("/callback/") || !location) {
		return undefined;
	}
	// The error page URL may still carry the error of an earlier attempt; the new one comes last.
	const error = URL.parse(location, request.url)?.searchParams.getAll("error").at(-1);
	return error === undefined ? undefined : (errorCode(error) ?? "unknown");
}

const MAX_PATH_LENGTH = 200;
const isRepeatedRateLimit = createRepeatFilter();

export async function auditAuthResponse(request: Request, response: Response): Promise<void> {
	const path = new URL(request.url).pathname.slice(AUTH_BASE_PATH.length).slice(0, MAX_PATH_LENGTH);
	const { status } = response;
	const ip = clientIp(request.headers);
	if (status === 429) {
		if (!isRepeatedRateLimit(`${ip}|${path}`)) {
			auditLog({ event: "auth.rate_limited", outcome: "failure", ip, detail: { path, status } });
		}
		return;
	}
	const denied = status === 401 || status === 403;
	const error = denied
		? await responseErrorCode(response)
		: callbackFailure(request, path, response);
	if (denied || error) {
		auditLog({ event: "auth.failed", outcome: "failure", ip, detail: { path, status, error } });
	}
}
