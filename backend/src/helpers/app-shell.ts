import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Context } from "hono";

/** Must match `html.cspNonce` in frontend/vite.config.ts. */
export const CSP_NONCE_PLACEHOLDER = "__CSP_NONCE__";

function webSocketOrigin(appUrl: string | undefined): string | undefined {
	if (!appUrl) {
		return undefined;
	}
	try {
		const url = new URL(appUrl);
		if (url.protocol !== "http:" && url.protocol !== "https:") {
			return undefined;
		}
		return `${url.protocol === "https:" ? "wss" : "ws"}://${url.host}`;
	} catch {
		return undefined;
	}
}

const cspPartsCache = new Map<string, { prefix: string; suffix: string }>();

function getCspParts(appUrl: string | undefined): { prefix: string; suffix: string } {
	const key = appUrl ?? "";
	let cached = cspPartsCache.get(key);
	if (!cached) {
		const connectSrc = ["'self'", webSocketOrigin(appUrl)].filter(Boolean).join(" ");
		cached = {
			prefix: "default-src 'self'; script-src 'self' 'nonce-",
			suffix: [
				"'",
				"style-src * 'unsafe-inline'",
				"img-src * data: blob:",
				"font-src * data:",
				"media-src * data: blob:",
				`connect-src ${connectSrc}`,
				"frame-src 'self' blob:",
				"worker-src 'self'",
				"manifest-src 'self'",
				"object-src 'none'",
				"base-uri 'none'",
				"form-action 'self'",
				"frame-ancestors 'self'",
			].join("; "),
		};
		cspPartsCache.set(key, cached);
	}
	return cached;
}

/**
 * Slide previews are `srcdoc` iframes that inherit this policy, so slide content may load images,
 * fonts and styles from anywhere; only scripts are restricted.
 */
export function buildContentSecurityPolicy(nonce: string, appUrl: string | undefined): string {
	const { prefix, suffix } = getCspParts(appUrl);
	return `${prefix}${nonce}${suffix}`;
}

export function createCspNonce(): string {
	return randomBytes(16).toString("base64");
}

const appShellTemplates = new Map<string, string>();

async function loadAppShell(root: string): Promise<string> {
	let template = appShellTemplates.get(root);
	if (template === undefined) {
		template = await readFile(join(root, "index.html"), "utf8");
		appShellTemplates.set(root, template);
	}
	return template;
}

export function renderAppShell(template: string, nonce: string): string {
	return template.replaceAll(CSP_NONCE_PLACEHOLDER, nonce);
}

export function serveAppShell(root: string) {
	return async (c: Context) => {
		const nonce = createCspNonce();
		const html = renderAppShell(await loadAppShell(root), nonce);
		c.header("Content-Security-Policy", buildContentSecurityPolicy(nonce, process.env.URL));
		// The nonce changes per response, so the shell must never be served from a cache.
		c.header("Cache-Control", "no-store");
		return c.html(html);
	};
}
