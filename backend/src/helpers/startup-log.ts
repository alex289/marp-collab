import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import rootPackage from "../../../package.json" with { type: "json" };
import { parseAdminEmails } from "../auth/admin-emails.ts";
import {
	type AuthProviderSummary,
	loadAuthIpAddressConfig,
	loadSignupPolicy,
} from "../auth/config.ts";
import { DEFAULT_GOTENBERG_URL } from "./gotenberg.ts";
import { logger, toSingleLine } from "./logger.ts";

const DEFAULT_PUBLIC_URL = "http://localhost:5173";
const DEFAULT_MAX_BODY_SIZE_MB = 200;
const DEFAULT_MAX_USER_STORAGE_MB = 5120;
const CUSTOM_CA_ENV_VARS = [
	"NODE_EXTRA_CA_CERTS",
	"NODE_USE_SYSTEM_CA",
	"SSL_CERT_FILE",
	"SSL_CERT_DIR",
] as const;

export type StartupLogOptions = {
	addressInfo: Pick<AddressInfo, "address" | "port" | "family">;
	providers: readonly AuthProviderSummary[];
	schemaVersion: number;
	env?: NodeJS.ProcessEnv;
	cwd?: string;
	logLevel?: string;
	nodeVersion?: string;
	version?: string;
	maxBodySizeMb?: number;
	maxUserStorageMb?: number;
	promotedAdmins?: number;
};

export type StartupLogFields = {
	mode: string;
	runtime: string;
	url: string;
	// Avoid top-level "hostname": pino-pretty hides it via `ignore: "pid,hostname"`.
	host: string;
	mcp: string;
	authProviders: string;
	signup: string;
	admins: string;
	authSecurity: string;
	storage: string;
	gotenberg: string;
	customCa?: string;
};

export type StartupLogEntry = {
	message: string;
	fields: StartupLogFields;
};

function pluralize(count: number, singular: string, plural = `${singular}s`): string {
	return `${count} ${count === 1 ? singular : plural}`;
}

function formatUrlHost(host: string): string {
	const trimmed = host.trim();
	if (trimmed.includes(":") && !trimmed.startsWith("[")) {
		return `[${trimmed}]`;
	}
	return trimmed;
}

function sanitizeUrl(rawUrl: string): string {
	const parsed = URL.parse(rawUrl);
	if (!parsed) {
		return "invalid URL";
	}
	const pathname = parsed.pathname === "/" ? "" : parsed.pathname.replace(/\/+$/, "");
	return `${parsed.protocol}//${parsed.host}${pathname}`;
}

function formatListenAddress(
	addressInfo: Pick<AddressInfo, "address" | "port">,
	configuredHostname: string | undefined,
): { listenUrl: string; host: string } {
	const configured = configuredHostname?.trim() || undefined;
	const boundHost = formatUrlHost(addressInfo.address);
	const isWildcard = addressInfo.address === "::" || addressInfo.address === "0.0.0.0";
	const listenHost = configured ? formatUrlHost(configured) : boundHost;
	const listenUrl = `http://${listenHost}:${addressInfo.port}`;

	if (!configured) {
		return {
			listenUrl,
			host: isWildcard
				? `all interfaces (${boundHost}:${addressInfo.port})`
				: `${boundHost}:${addressInfo.port}`,
		};
	}

	const normalizedConfigured = formatUrlHost(configured);
	if (normalizedConfigured === boundHost) {
		return {
			listenUrl,
			host: isWildcard
				? `${boundHost}:${addressInfo.port} (all interfaces)`
				: `${boundHost}:${addressInfo.port}`,
		};
	}

	return {
		listenUrl,
		host: `${toSingleLine(configured)} (${boundHost}:${addressInfo.port})`,
	};
}

function formatProviders(providers: readonly AuthProviderSummary[]): string {
	if (providers.length === 0) {
		return "0 configured (sign-in unavailable)";
	}
	const entries = providers.map(
		(provider) =>
			`${toSingleLine(provider.id)}: ${toSingleLine(provider.name)} [${provider.type === "oidc" ? "OIDC" : "OAuth"}]`,
	);
	return `${providers.length} configured (${entries.join(", ")})`;
}

function formatSignupPolicy(env: NodeJS.ProcessEnv): string {
	const policy = loadSignupPolicy(env);
	if (policy.disabled) {
		return "disabled (existing users only)";
	}
	const parts: string[] = [];
	if (policy.allowedDomains.size > 0) {
		parts.push(`${pluralize(policy.allowedDomains.size, "allowed domain")}`);
	}
	if (policy.allowedEmails.size > 0) {
		parts.push(`${pluralize(policy.allowedEmails.size, "allowed email")}`);
	}
	if (parts.length > 0) {
		return `restricted (${parts.join(", ")})`;
	}
	return "open";
}

function formatAdmins(env: NodeJS.ProcessEnv, promotedAdmins: number): string {
	const configured = parseAdminEmails(env).size;
	if (configured === 0) {
		return "none via ADMIN_EMAILS";
	}
	const suffix = promotedAdmins > 0 ? ` (${promotedAdmins} promoted)` : "";
	return `${configured} configured via ADMIN_EMAILS${suffix}`;
}

function formatAuthSecurity(env: NodeJS.ProcessEnv): string {
	const parts: string[] = [
		env.AUTH_RATE_LIMIT_ENABLED === "false" ? "rate limit disabled" : "rate limit enabled",
	];

	const rotatedSecretsCount = (env.BETTER_AUTH_SECRETS ?? "")
		.split(",")
		.map((entry) => entry.trim())
		.filter(Boolean).length;
	if (rotatedSecretsCount > 0) {
		parts.push(`secret rotation (${pluralize(rotatedSecretsCount, "key")})`);
	}

	const { ipAddressHeaders, trustedProxies } = loadAuthIpAddressConfig(env);
	const header = ipAddressHeaders?.[0];
	const proxyCount = trustedProxies?.length ?? 0;
	if (header && proxyCount > 0) {
		parts.push(
			`IP header ${header} (${pluralize(proxyCount, "trusted proxy", "trusted proxies")})`,
		);
	} else if (header) {
		parts.push(`IP header ${header}`);
	} else if (proxyCount > 0) {
		parts.push(pluralize(proxyCount, "trusted proxy", "trusted proxies"));
	}

	return parts.join(", ");
}

function formatCustomCa(env: NodeJS.ProcessEnv): string | undefined {
	const configured = CUSTOM_CA_ENV_VARS.flatMap((name) => {
		const value = env[name]?.trim();
		return value ? [`${name}=${toSingleLine(value)}`] : [];
	});
	return configured.length > 0 ? configured.join(", ") : undefined;
}

function parsePositiveNumber(value: string | undefined, fallback: number): number {
	const parsed = Number(value);
	return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function buildStartupLog({
	addressInfo,
	providers,
	schemaVersion,
	env = process.env,
	cwd = process.cwd(),
	logLevel = logger.level,
	nodeVersion = process.version,
	version = rootPackage.version,
	maxBodySizeMb,
	maxUserStorageMb,
	promotedAdmins = 0,
}: StartupLogOptions): StartupLogEntry {
	const dev = env.NODE_ENV === "development";
	const { listenUrl, host } = formatListenAddress(addressInfo, env.HOSTNAME);

	const rawUrl = env.URL?.trim();
	const effectiveUrl = rawUrl || DEFAULT_PUBLIC_URL;
	const safePublicUrl = sanitizeUrl(effectiveUrl);
	const url = rawUrl ? safePublicUrl : `${safePublicUrl} (default; URL not set)`;

	const mcpParsed = URL.parse("/mcp", effectiveUrl);
	const mcpUrl = mcpParsed ? sanitizeUrl(mcpParsed.href) : "/mcp";
	const dcrEnabled = env.MCP_ALLOW_DYNAMIC_CLIENT_REGISTRATION === "true";
	const mcp = dcrEnabled
		? `enabled (${mcpUrl}, CIMD + dynamic client registration)`
		: `enabled (${mcpUrl}, CIMD only; dynamic client registration disabled)`;

	const dataPath = resolve(cwd, env.DATA_PATH?.trim() || "data");
	const uploadLimitMb =
		maxBodySizeMb !== undefined && Number.isFinite(maxBodySizeMb) && maxBodySizeMb > 0
			? maxBodySizeMb
			: parsePositiveNumber(env.MAX_BODY_SIZE_MB, DEFAULT_MAX_BODY_SIZE_MB);
	const storageQuotaMb =
		maxUserStorageMb !== undefined && Number.isFinite(maxUserStorageMb) && maxUserStorageMb > 0
			? maxUserStorageMb
			: parsePositiveNumber(env.MAX_USER_STORAGE_MB, DEFAULT_MAX_USER_STORAGE_MB);

	const rawGotenberg = env.GOTENBERG_URL?.trim();
	const safeGotenberg = sanitizeUrl(rawGotenberg || DEFAULT_GOTENBERG_URL);
	const gotenberg = rawGotenberg ? safeGotenberg : `${safeGotenberg} (default)`;

	const customCa = formatCustomCa(env);
	const fields: StartupLogFields = {
		mode: dev
			? "development (API only; frontend via Vite)"
			: "production (serving static frontend)",
		runtime: `Node ${nodeVersion}, log level: ${logLevel}`,
		url,
		host,
		mcp,
		authProviders: formatProviders(providers),
		signup: formatSignupPolicy(env),
		admins: formatAdmins(env, promotedAdmins),
		authSecurity: formatAuthSecurity(env),
		storage: `${dataPath} (schema v${schemaVersion}, ${storageQuotaMb} MB/user quota, ${uploadLimitMb} MB max upload)`,
		gotenberg,
		...(customCa && { customCa }),
	};

	return {
		message: `MarpCollab v${version} — Listening on ${listenUrl}`,
		fields,
	};
}

export function logStartup(options: StartupLogOptions): void {
	const { message, fields } = buildStartupLog(options);
	logger.info(fields, message);
}
