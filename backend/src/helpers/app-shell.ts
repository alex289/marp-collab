import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Context } from "hono";

/** Must match `html.cspNonce` in frontend/vite.config.ts. */
export const CSP_NONCE_PLACEHOLDER = "__CSP_NONCE__";

/** WebSocket origin for the collab connection, derived from the public app URL. */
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

/**
 * Policy for the app shell. Slide previews are `srcdoc` iframes, which inherit this policy, so it
 * must also cover slide content: user Markdown and themes may load images, fonts and stylesheets
 * from anywhere. Scripts are the part worth restricting: only the bundle and nonce-tagged inline
 * scripts run, so injected markup cannot execute code even if it gets past sanitizing.
 */
export function buildContentSecurityPolicy(nonce: string, appUrl: string | undefined): string {
	const connectSrc = ["'self'", webSocketOrigin(appUrl)].filter(Boolean).join(" ");
	return [
		"default-src 'self'",
		`script-src 'self' 'nonce-${nonce}'`,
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
	].join("; ");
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

/** Serves index.html with a fresh CSP nonce per response. */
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
