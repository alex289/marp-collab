import { betterAuth } from "better-auth";
import { db } from "./db/db.ts";
import { genericOAuth, jwt, lastLoginMethod } from "better-auth/plugins";
import { mcp } from "@better-auth/mcp";
import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { MCP_SCOPES, mcpResource } from "./mcp/config.ts";
import { getAuthProviders, loadAuthIpAddressConfig } from "./auth/config.ts";
import { roleForNewUser } from "./auth/admin-emails.ts";
import { closeSessionConnections } from "./collab/connections.ts";

const allowDynamicClientRegistration = process.env.MCP_ALLOW_DYNAMIC_CLIENT_REGISTRATION === "true";

export const auth = betterAuth({
	baseURL: process.env.URL ?? "http://localhost:5173",
	secret: process.env.AUTH_SECRET,
	basePath: "/api/v1/auth",
	disabledPaths: ["/token"],
	database: db,
	session: {
		cookieCache: {
			enabled: true,
			maxAge: 1 * 60,
		},
	},
	databaseHooks: {
		user: {
			create: {
				// oxlint-disable-next-line require-await
				before: async (user) => ({ data: { role: roleForNewUser(user.email) } }),
			},
		},
		session: {
			delete: {
				// Sign-out and session revocation must also end open collab connections, which are
				// only authenticated when they are set up.
				// oxlint-disable-next-line require-await
				after: async (session) => {
					closeSessionConnections([session.id]);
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

export type AuthSession = typeof auth.$Infer.Session;
