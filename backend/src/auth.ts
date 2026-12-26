import { betterAuth } from "better-auth";
import { createAuthMiddleware } from "better-auth/api";
import { db } from "./db/db.ts";
import { genericOAuth, jwt, lastLoginMethod } from "better-auth/plugins";
import { mcp } from "@better-auth/mcp";
import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { MCP_SCOPES, mcpResource } from "./mcp/config.ts";
import {
	checkSignup,
	getAuthProviders,
	loadAuthIpAddressConfig,
	loadSignupPolicy,
} from "./auth/config.ts";
import { roleForNewUser } from "./auth/admin-emails.ts";
import {
	AUTH_BASE_PATH,
	auditAuthResponse,
	auditConsent,
	auditSessionCreated,
	auditSessionDeleted,
	auditUserCreated,
} from "./auth/audit.ts";
import { closeSessionConnections } from "./collab/connections.ts";
import { logger } from "./helpers/logger.ts";

const allowDynamicClientRegistration = process.env.MCP_ALLOW_DYNAMIC_CLIENT_REGISTRATION === "true";

export const auth = betterAuth({
	baseURL: process.env.URL ?? "http://localhost:5173",
	secret: process.env.AUTH_SECRET,
	basePath: AUTH_BASE_PATH,
	disabledPaths: ["/token"],
	database: db,
	session: {
		cookieCache: {
			enabled: true,
			maxAge: 1 * 60,
		},
	},
	hooks: {
		// oxlint-disable-next-line require-await
		after: createAuthMiddleware(async (ctx) => {
			auditConsent(ctx);
		}),
	},
	databaseHooks: {
		user: {
			create: {
				// oxlint-disable-next-line require-await
				before: async (user) => ({ data: { role: roleForNewUser(user.email) } }),
				// oxlint-disable-next-line require-await
				after: async (user, context) => {
					auditUserCreated(user, context);
				},
			},
		},
		session: {
			create: {
				// oxlint-disable-next-line require-await
				after: async (session) => {
					auditSessionCreated(session);
				},
			},
			delete: {
				// Sign-out and session revocation must also end open collab connections, which are
				// only authenticated when they are set up.
				// oxlint-disable-next-line require-await
				after: async (session, context) => {
					closeSessionConnections([session.id]);
					auditSessionDeleted(session, context);
				},
			},
		},
	},
	telemetry: {
		enabled: false,
	},
	rateLimit: {
		enabled: process.env.AUTH_RATE_LIMIT_ENABLED !== "false",
	},
	advanced: {
		ipAddress: loadAuthIpAddressConfig(),
		database: {
			generateId: "uuid",
		},
		cookiePrefix: "marp-collab",
	},
	verification: {
		storeIdentifier: "hashed",
		storeInDatabase: true,
	},
	emailAndPassword: {
		enabled: false,
	},
	user: {
		additionalFields: {
			role: {
				type: "string",
				defaultValue: "user",
				// Without this, anyone could make themselves an admin through the auth endpoints.
				input: false,
			},
		},
		validateUserInfo: ({ user, source }) => {
			// Better Auth also calls this when existing users sign in, which the policy must not block.
			if (source.action !== "create-user") {
				return;
			}
			const signup = checkSignup(loadSignupPolicy(), user.email);
			if (signup.allowed) {
				return;
			}
			logger.warn(
				{
					reason: signup.reason,
					emailDomain: signup.emailDomain,
					providerId: source.oauth?.providerId,
				},
				"Sign-up rejected by instance policy",
			);
			// The login page matches on this code to explain the rejection.
			return {
				error: "signup_disabled",
				errorDescription: "New account sign-ups are restricted on this server",
			};
		},
	},
	plugins: [
		jwt({ disableSettingJwtHeader: true }),
		mcp({
			loginPage: "/login",
			consentPage: "/consent",
			resource: mcpResource,
			scopes: MCP_SCOPES,
			grantTypes: ["authorization_code", "refresh_token"],
			refreshTokenReuseInterval: 30,
			allowDynamicClientRegistration,
			allowUnauthenticatedClientRegistration: allowDynamicClientRegistration,
			// Clients come only from CIMD or opt-in registration; users must not manage them directly.
			clientPrivileges: ({ action }) => action === "create" && allowDynamicClientRegistration,
			clientRegistrationDefaultApplicationType: "infer",
			clientRegistrationDefaultScopes: MCP_SCOPES,
		}),
		cimd({ fetchClientMetadataResource, metadataProfile: "mcp-2026-07-28" }),
		genericOAuth({
			config: getAuthProviders(),
		}),
		lastLoginMethod({
			cookieName: "marp-collab.last_used_login_method",
			storeInDatabase: false,
		}),
	],
});

export async function handleAuthRequest(request: Request): Promise<Response> {
	const response = await auth.handler(request);
	await auditAuthResponse(request, response);
	return response;
}

export type AuthSession = typeof auth.$Infer.Session;
