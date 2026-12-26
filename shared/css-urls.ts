// `(` ends an unquoted target so runs of `url(url(…` scan in linear time.
const cssUrl = /url\(\s*(?:"([^"\n]*)"|'([^'\n]*)'|([^'"\s()]+))\s*\)/gi;

export function replaceCssUrls(css: string, replaceUrl: (url: string) => string): string {
	return css.replace(cssUrl, (_match, double?: string, single?: string, bare?: string) => {
		if (double !== undefined) {
			return `url("${replaceUrl(double)}")`;
		}
		return single === undefined ? `url(${replaceUrl(bare!)})` : `url('${replaceUrl(single)}')`;
	});
}

/** Browsers send neither part to the server as a file name. */
export function splitUrlSuffix(url: string): { path: string; fragment: string } {
	const hash = url.indexOf("#");
	const beforeFragment = hash === -1 ? url : url.slice(0, hash);
	return {
		path: beforeFragment.split("?", 1)[0]!,
		fragment: hash === -1 ? "" : url.slice(hash),
	};
}
