const nonceRegex = /^[A-Za-z0-9+/_-]+={0,2}$/;

let cachedMeta: HTMLMetaElement | null = null;
const noncedHtmlCache = new Map<string, { nonce: string | undefined; html: string }>();

/** Browsers hide the `nonce` attribute after parsing, so this reads the property instead. */
export function getCspNonce(): string | undefined {
	if (typeof document === "undefined") {
		return undefined;
	}
	if (!cachedMeta || !cachedMeta.isConnected) {
		cachedMeta = document.querySelector<HTMLMetaElement>('meta[property="csp-nonce"]');
	}
	const nonce = cachedMeta?.nonce;
	return nonce && nonceRegex.test(nonce) ? nonce : undefined;
}

/** `srcdoc` iframes inherit the page's CSP, so their inline scripts need the page's nonce. */
export function addScriptNonce(html: string, nonce: string | undefined): string {
	if (!nonce || !nonceRegex.test(nonce)) {
		return html;
	}
	return html.replace(/<script(?=[\s>])/gi, `<script nonce="${nonce}"`);
}

export function withCspNonce(html: string): string {
	const nonce = getCspNonce();
	const cached = noncedHtmlCache.get(html);
	if (cached && cached.nonce === nonce) {
		return cached.html;
	}
	const result = addScriptNonce(html, nonce);
	if (noncedHtmlCache.size >= 16) {
		noncedHtmlCache.clear();
	}
	noncedHtmlCache.set(html, { nonce, html: result });
	return result;
}
