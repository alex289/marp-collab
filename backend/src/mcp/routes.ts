import { Hono } from "hono";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { requireMcpAuth } from "@better-auth/mcp";
import { createResourceServerChallenge, verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import { APIError } from "better-auth/api";
import { createInsufficientScopeError } from "better-auth/oauth2";
import { z } from "zod";
import { auth } from "../auth.ts";
import { clientIp } from "../auth/audit.ts";
import { hasMcpGrant } from "../db/models/mcp-client.ts";
import { getUserById } from "../db/models/user.ts";
import { auditLog, createRepeatFilter } from "../helpers/audit-log.ts";
import { MCP_READ_SCOPE, MCP_WRITE_SCOPE, MCP_SCOPES, mcpResource } from "./config.ts";
import { createPresentationServer, WRITE_TOOL_NAMES } from "./server.ts";

export const mcpRouter = new Hono();

const writeToolCallSchema = z.object({
	method: z.literal("tools/call"),
	params: z.object({
		name: z.enum(WRITE_TOOL_NAMES),
	}),
});

const verifiedUserIds = new WeakMap<Request, string>();
const revokedGrantRequests = new WeakSet<Request>();
const isRepeatedDenial = createRepeatFilter();

function auditMcpDenial(request: Request, { status }: Response): void {
	// Clients start OAuth discovery with a request that has no token; that is not a failed attempt.
	if ((status !== 401 && status !== 403) || !request.headers.has("authorization")) {
		return;
	}
	const actorUserId = verifiedUserIds.get(request);
	const ip = clientIp(request.headers);
	let reason = actorUserId ? "user_not_found" : "invalid_token";
	if (status === 403) {
		reason = "insufficient_scope";
	} else if (revokedGrantRequests.has(request)) {
		reason = "grant_revoked";
	}
	if (!isRepeatedDenial(`${ip}|${actorUserId}|${reason}`)) {
		auditLog({
			event: "mcp.access_denied",
			outcome: "failure",
			actorUserId,
			ip,
			detail: { status, reason },
		});
	}
}

function revokedGrantResponse(request: Request): Response {
	const challenge = createResourceServerChallenge(
		new APIError("UNAUTHORIZED", {
			error: "invalid_token",
			error_description: "Access was revoked",
		}),
		mcpResource,
		{ challengeScopes: MCP_SCOPES, request },
	);
	return Response.json(
		{ error: "Access was revoked" },
		{ status: 401, headers: new Headers(challenge?.headers) },
	);
}

const handleMcp = requireMcpAuth(
	auth,
	async (request, claims) => {
		if (typeof claims.sub === "string") {
			verifiedUserIds.set(request, claims.sub);
		}
		if (typeof claims.sub !== "string" || !getUserById(claims.sub)) {
			return Response.json({ error: "User not found" }, { status: 401 });
		}
		// Access tokens are self-contained JWTs that stay valid until they expire, so revoking a client
		// only takes effect immediately because of this check.
		if (
			typeof claims.azp !== "string" ||
			typeof claims.iat !== "number" ||
			!hasMcpGrant(claims.sub, claims.azp, claims.iat)
		) {
			revokedGrantRequests.add(request);
			return revokedGrantResponse(request);
		}
		const scopes = new Set(typeof claims.scope === "string" ? claims.scope.split(" ") : []);
		// Challenge before entering the SDK, which turns tool exceptions into JSON-RPC errors.
		const body: unknown = await request
			.clone()
			.json()
			.catch(() => null);
		if (writeToolCallSchema.safeParse(body).success && !scopes.has(MCP_WRITE_SCOPE)) {
			throw createInsufficientScopeError(MCP_SCOPES);
		}
		const userId = claims.sub;
		return createMcpHandler(() => createPresentationServer(userId, scopes)).fetch(request);
	},
	{
		resource: mcpResource,
		requiredScopes: [MCP_READ_SCOPE],
		// Include write and offline_access so new clients can edit and receive refresh tokens.
		challengeScopes: MCP_SCOPES,
	},
);

mcpRouter.post("/mcp", async (c) => {
	// DPoP proofs target the public resource, including behind Vite or a reverse proxy.
	// Copy explicit fields: Hono's Node Request wrapper cannot be used as RequestInit.
	const init = {
		method: c.req.method,
		headers: c.req.raw.headers,
		body: c.req.raw.body,
		duplex: "half" as const,
		signal: c.req.raw.signal,
	};
	const request = new Request(mcpResource, init);
	const response = await handleMcp(request);
	auditMcpDenial(request, response);
	return response;
});
mcpRouter.all("/mcp", (c) => {
	c.header("Allow", "POST, OPTIONS");
	return c.body(null, 405);
});

const mcpResourcePath = new URL(mcpResource).pathname.replace(/\/$/, "");
const protectedResourceMetadataPaths = new Set([
	"/.well-known/oauth-protected-resource",
	`/.well-known/oauth-protected-resource${mcpResourcePath}`,
]);

// @better-auth/mcp strips offline_access from Protected Resource Metadata, so clients that read
// scopes only from PRM never request refresh tokens.
async function handleWellKnown(request: Request): Promise<Response> {
	const response = await auth.handler(request);
	const { pathname } = new URL(request.url);
	if (
		request.method !== "GET" ||
		response.status !== 200 ||
		!protectedResourceMetadataPaths.has(pathname)
	) {
		return response;
	}
	const body = await response.text();
	let metadata: unknown;
	try {
		metadata = JSON.parse(body);
	} catch {
		return new Response(body, { status: response.status, headers: response.headers });
	}
	if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
		return new Response(body, { status: response.status, headers: response.headers });
	}
	const record = metadata as Record<string, unknown>;
	const scopes = Array.isArray(record.scopes_supported)
		? record.scopes_supported.filter((scope): scope is string => typeof scope === "string")
		: [];
	const headers = new Headers(response.headers);
	headers.delete("content-length");
	return new Response(
		JSON.stringify({
			...record,
			scopes_supported: [...new Set([...scopes, ...MCP_SCOPES])],
		}),
		{ status: response.status, headers },
	);
}

// These discovery paths sit outside the normal auth base path and must be public.
mcpRouter.on(["GET", "OPTIONS"], "/.well-known/*", (c) => handleWellKnown(c.req.raw));

async function getConsentDetails(request: Request) {
	const params = new URL(request.url).searchParams;
	const signed = new Set(["sig", "ba_param", ...params.getAll("ba_param")]);
	const query = new URLSearchParams([...params].filter(([key]) => signed.has(key))).toString();
	const { secret } = await auth.$context;
	if (!(await verifyOAuthQueryParams(query, secret))) {
		return null;
	}
	const verified = new URLSearchParams(query);
	const clientId = verified.get("client_id");
	const redirectUri = verified.get("redirect_uri");
	const scopes = [...new Set(verified.get("scope")?.split(" ").filter(Boolean) ?? [])];
	if (!clientId || !redirectUri || scopes.some((scope) => !MCP_SCOPES.includes(scope))) {
		return null;
	}
	const client = await auth.api.getOAuthClientPublic({
		query: { client_id: clientId },
		headers: request.headers,
	});
	return {
		name: client.client_name ?? "AI client",
		redirectHost: new URL(redirectUri).host || new URL(redirectUri).protocol,
		scopes,
		oauthQuery: query,
	};
}

export const mcpConsentRouter = new Hono();
mcpConsentRouter.get("/consent", async (c) => {
	c.header("Cache-Control", "no-store");
	try {
		const details = await getConsentDetails(c.req.raw);
		return details
			? c.json(details)
			: c.json(
					{ error: "Invalid or expired authorization request. Reconnect from your AI client." },
					400,
				);
	} catch {
		return c.json(
			{ error: "Unable to load authorization request. Reconnect from your AI client." },
			400,
		);
	}
});
