import { deepStrictEqual, equal, match, ok } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { describe, test } from "node:test";
import { buildStartupLog } from "./startup-log.ts";

describe("startup log", () => {
	test("formats a default development configuration", () => {
		const entry = buildStartupLog({
			addressInfo: { address: "::", family: "IPv6", port: 8787 },
			providers: [],
			schemaVersion: 8,
			env: { NODE_ENV: "development" },
			cwd: "/srv/marp-collab",
			logLevel: "info",
			nodeVersion: "v24.0.0",
			version: "0.10.0",
		});

		equal(entry.message, "MarpCollab v0.10.0 — Listening on http://[::]:8787");
		deepStrictEqual(entry.fields, {
			mode: "development (API only; frontend via Vite)",
			runtime: "Node v24.0.0, log level: info",
			url: "http://localhost:5173 (default; URL not set)",
			host: "all interfaces ([::]:8787)",
			mcp: "enabled (http://localhost:5173/mcp, CIMD only; dynamic client registration disabled)",
			authProviders: "0 configured (sign-in unavailable)",
			signup: "open",
			admins: "none via ADMIN_EMAILS",
			authSecurity: "rate limit enabled",
			storage: "/srv/marp-collab/data (schema v8, 5120 MB/user quota, 200 MB max upload)",
			gotenberg: "http://gotenberg:3000 (default)",
		});
	});

	test("formats a full production configuration with providers, restrictions, proxy, and custom CA", () => {
		const entry = buildStartupLog({
			addressInfo: { address: "172.18.0.3", family: "IPv4", port: 8787 },
			providers: [
				{ id: "0", name: "Authentik", type: "oidc" },
				{ id: "1", name: "GitHub", type: "oauth" },
			],
			schemaVersion: 8,
			env: {
				NODE_ENV: "production",
				URL: "https://slides.example.com/",
				HOSTNAME: "marp-collab",
				DATA_PATH: "/app/data",
				MCP_ALLOW_DYNAMIC_CLIENT_REGISTRATION: "true",
				AUTH_ALLOWED_EMAIL_DOMAINS: "example.com",
				AUTH_ALLOWED_EMAILS: "ada@partner.test, grace@partner.test",
				ADMIN_EMAILS: "admin@example.com, ops@example.com",
				AUTH_SECRET: "super-secret-value-never-log-this-ever",
				BETTER_AUTH_SECRETS: "2:super-secret-new-key-value,1:super-secret-old-key-value",
				AUTH_IP_ADDRESS_HEADER: "X-Real-IP",
				AUTH_TRUSTED_PROXIES: "192.0.2.10, 2001:db8::/64",
				GOTENBERG_URL: "http://127.0.0.1:8912/",
				NODE_EXTRA_CA_CERTS: "/certs/corp-ca.pem",
				NODE_USE_SYSTEM_CA: "1",
			},
			cwd: "/app",
			logLevel: "debug",
			nodeVersion: "v26.0.0",
			version: "0.10.0",
			maxBodySizeMb: 50,
			maxUserStorageMb: 1024,
			promotedAdmins: 1,
		});

		equal(entry.message, "MarpCollab v0.10.0 — Listening on http://marp-collab:8787");
		deepStrictEqual(entry.fields, {
			mode: "production (serving static frontend)",
			runtime: "Node v26.0.0, log level: debug",
			url: "https://slides.example.com",
			host: "marp-collab (172.18.0.3:8787)",
			mcp: "enabled (https://slides.example.com/mcp, CIMD + dynamic client registration)",
			authProviders: "2 configured (0: Authentik [OIDC], 1: GitHub [OAuth])",
			signup: "restricted (1 allowed domain, 2 allowed emails)",
			admins: "2 configured via ADMIN_EMAILS (1 promoted)",
			authSecurity:
				"rate limit enabled, secret rotation (2 keys), IP header x-real-ip (2 trusted proxies)",
			storage: "/app/data (schema v8, 1024 MB/user quota, 50 MB max upload)",
			gotenberg: "http://127.0.0.1:8912",
			customCa: "NODE_EXTRA_CA_CERTS=/certs/corp-ca.pem, NODE_USE_SYSTEM_CA=1",
		});

		// Secrets and individual email addresses must never appear in startup logs.
		const serialized = JSON.stringify(entry);
		for (const sensitive of [
			"super-secret-value-never-log-this-ever",
			"super-secret-new-key-value",
			"super-secret-old-key-value",
			"ada@partner.test",
			"grace@partner.test",
			"admin@example.com",
			"ops@example.com",
		]) {
			equal(serialized.includes(sensitive), false, `should not log ${sensitive}`);
		}
	});

	test("reports disabled signup, disabled auth rate limit, and strips URL credentials", () => {
		const entry = buildStartupLog({
			addressInfo: { address: "127.0.0.1", family: "IPv4", port: 9000 },
			providers: [{ id: "0", name: "Keycloak", type: "oidc" }],
			schemaVersion: 8,
			env: {
				URL: "https://user:pass@slides.example.com/subpath/",
				HOSTNAME: "127.0.0.1",
				AUTH_DISABLE_SIGNUP: "true",
				AUTH_RATE_LIMIT_ENABLED: "false",
				GOTENBERG_URL: "http://gotenberg-user:gotenberg-pass@gotenberg:3000/v1/",
			},
			cwd: "/app",
			logLevel: "info",
			nodeVersion: "v24.0.0",
			version: "0.10.0",
		});

		equal(entry.message, "MarpCollab v0.10.0 — Listening on http://127.0.0.1:9000");
		equal(entry.fields.url, "https://slides.example.com/subpath");
		equal(entry.fields.host, "127.0.0.1:9000");
		equal(
			entry.fields.mcp,
			"enabled (https://slides.example.com/mcp, CIMD only; dynamic client registration disabled)",
		);
		equal(entry.fields.signup, "disabled (existing users only)");
		equal(entry.fields.authSecurity, "rate limit disabled");
		equal(entry.fields.gotenberg, "http://gotenberg:3000/v1");

		const serialized = JSON.stringify(entry);
		equal(serialized.includes("pass"), false);
		equal(serialized.includes("gotenberg-user"), false);
	});

	test("handles IPv6, wildcard IPv4, and bracketed hostnames cleanly", () => {
		const ipv6Loopback = buildStartupLog({
			addressInfo: { address: "::1", family: "IPv6", port: 8787 },
			providers: [],
			schemaVersion: 8,
			env: { HOSTNAME: "[::1]" },
			version: "0.10.0",
		});
		equal(ipv6Loopback.message, "MarpCollab v0.10.0 — Listening on http://[::1]:8787");
		equal(ipv6Loopback.fields.host, "[::1]:8787");

		const ipv4Wildcard = buildStartupLog({
			addressInfo: { address: "0.0.0.0", family: "IPv4", port: 8787 },
			providers: [],
			schemaVersion: 8,
			env: { HOSTNAME: "0.0.0.0" },
			version: "0.10.0",
		});
		equal(ipv4Wildcard.message, "MarpCollab v0.10.0 — Listening on http://0.0.0.0:8787");
		equal(ipv4Wildcard.fields.host, "0.0.0.0:8787 (all interfaces)");
	});

	test("renders every startup field through pino-pretty without hiding host or url", () => {
		const startupLogUrl = new URL("./startup-log.ts", import.meta.url);
		const output = execFileSync(
			process.execPath,
			[
				"--input-type=module",
				"--eval",
				`
					import { logStartup } from ${JSON.stringify(startupLogUrl.href)};
					logStartup({
						addressInfo: { address: "127.0.0.1", family: "IPv4", port: 8787 },
						providers: [{ id: "0", name: "Authentik", type: "oidc" }],
						schemaVersion: 8,
						env: {
							NODE_ENV: "production",
							URL: "https://slides.example.com",
							HOSTNAME: "127.0.0.1",
							DATA_PATH: "/app/data",
						},
					});
				`,
			],
			{
				encoding: "utf8",
				env: { ...process.env, LOG_LEVEL: "info" },
			},
		);

		match(output, /INFO: MarpCollab v\S+ — Listening on http:\/\/127\.0\.0\.1:8787/);
		ok(output.includes('url: "https://slides.example.com"'));
		ok(output.includes('host: "127.0.0.1:8787"'));
		ok(output.includes('mcp: "enabled (https://slides.example.com/mcp'));
		ok(output.includes('authProviders: "1 configured (0: Authentik [OIDC])"'));
		ok(output.includes('gotenberg: "http://gotenberg:3000 (default)"'));
	});
});
