const nonceRegex = /^[A-Za-z0-9+/_-]+={0,2}$/;

/**
 * The per-response nonce the server put into the page's Content-Security-Policy. Browsers hide the
 * `nonce` attribute from the DOM after parsing, so read the property instead.
 */
export function getCspNonce(): string | undefined {
	if (typeof document === "undefined") {
		return undefined;
	}
	const meta = document.querySelector<HTMLMetaElement>('meta[property="csp-nonce"]');
	const nonce = meta?.nonce;
	return nonce && nonceRegex.test(nonce) ? nonce : undefined;
}

/**
 * `srcdoc` iframes inherit the page's Content-Security-Policy, so their inline scripts need the
 * page's nonce to run.
 */
export function addScriptNonce(html: string, nonce: string | undefined): string {
	if (!nonce || !nonceRegex.test(nonce)) {
		return html;
	}
	return html.replace(/<script(?=[\s>])/gi, `<script nonce="${nonce}"`);
}

export function withCspNonce(html: string): string {
	return addScriptNonce(html, getCspNonce());
}
