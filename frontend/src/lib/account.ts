export type AccountStorage = { usedBytes: number; limitBytes: number };

export type AccountSession = {
	id: string;
	createdAt: string;
	updatedAt: string;
	expiresAt: string;
	ipAddress: string | null;
	userAgent: string | null;
	isCurrent: boolean;
};

export type McpClient = {
	clientId: string;
	name: string | null;
	uri: string | null;
	scopes: string[];
	createdAt: string;
	updatedAt: string;
	hasOfflineAccess: boolean;
	activeTokenCount: number;
};

const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB"];

export function formatBytes(bytes: number): string {
	let value = Math.max(0, bytes);
	let unit = 0;
	// 1023.95 would already be rounded up to 1024.
	while (value >= 1023.95 && unit < BYTE_UNITS.length - 1) {
		value /= 1024;
		unit += 1;
	}
	return `${Number(value.toFixed(1))} ${BYTE_UNITS[unit]}`;
}

export type StorageLevel = "ok" | "high" | "critical";

export function getStorageLevel(usedBytes: number, limitBytes: number): StorageLevel {
	if (usedBytes >= limitBytes * 0.9) {
		return "critical";
	}
	return usedBytes >= limitBytes * 0.75 ? "high" : "ok";
}

// Order matters: most browsers also name the ones they are derived from or compatible with.
const BROWSERS: Array<[name: string, pattern: RegExp]> = [
	["Edge", /\bEdg(?:e|A|iOS)?\//],
	["Opera", /\b(?:OPR|Opera|OPT)\//],
	["Samsung Internet", /\bSamsungBrowser\//],
	["Firefox", /\b(?:Firefox|FxiOS)\//],
	["Chrome", /\b(?:Chrome|HeadlessChrome|CriOS)\//],
	["Safari", /\bSafari\//],
];

const OPERATING_SYSTEMS: Array<[name: string, pattern: RegExp]> = [
	["iPadOS", /\biPad\b/],
	["iOS", /\b(?:iPhone|iPod)\b/],
	["Android", /\bAndroid\b/],
	["ChromeOS", /\bCrOS\b/],
	["Windows", /\bWindows\b/],
	["macOS", /\bMac(?:intosh| OS X)\b/],
	["Linux", /\bLinux\b/],
];

const MOBILE_SYSTEMS = new Set(["iPadOS", "iOS", "Android"]);

function firstMatch(patterns: Array<[string, RegExp]>, value: string): string | undefined {
	return patterns.find(([, pattern]) => pattern.test(value))?.[0];
}

/** Best-effort label for recognizing a device. The value is client-supplied, so never trust it. */
export function describeUserAgent(userAgent: string | null): { label: string; isMobile: boolean } {
	const browser = firstMatch(BROWSERS, userAgent ?? "");
	const system = firstMatch(OPERATING_SYSTEMS, userAgent ?? "");
	return {
		label: browser && system ? `${browser} on ${system}` : (browser ?? system ?? "Unknown device"),
		isMobile: system !== undefined && MOBILE_SYSTEMS.has(system),
	};
}

const RELATIVE_UNITS: Array<[unit: Intl.RelativeTimeFormatUnit, seconds: number]> = [
	["year", 365 * 24 * 60 * 60],
	["month", 30 * 24 * 60 * 60],
	["day", 24 * 60 * 60],
	["hour", 60 * 60],
	["minute", 60],
];

const relativeTimeFormatter = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

export function formatTimeAgo(value: string, now = Date.now()): string {
	const seconds = (now - new Date(value).getTime()) / 1000;
	for (const [unit, unitSeconds] of RELATIVE_UNITS) {
		if (seconds >= unitSeconds) {
			return relativeTimeFormatter.format(-Math.floor(seconds / unitSeconds), unit);
		}
	}
	return "just now";
}

/** Clients that identify with a metadata document use its URL as their client ID. */
export function getClientHost(client: Pick<McpClient, "clientId" | "uri">): string | null {
	for (const value of [client.uri, client.clientId]) {
		const host = value && URL.canParse(value) ? new URL(value).host : "";
		if (host) {
			return host;
		}
	}
	return null;
}
