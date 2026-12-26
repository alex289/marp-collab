export type CssUrlReference = {
	from: number;
	to: number;
	reference: string;
};

function isCssIdentChar(code: number): boolean {
	return (
		(code >= 97 && code <= 122) || // a-z
		(code >= 65 && code <= 90) || // A-Z
		(code >= 48 && code <= 57) || // 0-9
		code === 45 || // -
		code === 95 || // _
		code >= 128
	);
}

function isWhitespace(code: number): boolean {
	return code === 32 || code === 9 || code === 10 || code === 13 || code === 12;
}

/**
 * Scans CSS `url(...)` calls while skipping comments and quoted strings, without
 * pulling in a full CSS parser.
 */
export function collectCssReferences(content: string): CssUrlReference[] {
	const references: CssUrlReference[] = [];
	const len = content.length;
	let i = 0;

	while (i < len) {
		const ch = content.charCodeAt(i);

		// Skip CSS comments: /* ... */
		if (ch === 47 && i + 1 < len && content.charCodeAt(i + 1) === 42) {
			const end = content.indexOf("*/", i + 2);
			i = end === -1 ? len : end + 2;
			continue;
		}

		// Skip quoted strings: "..." or '...'
		if (ch === 34 || ch === 39) {
			const quote = ch;
			i += 1;
			while (i < len) {
				const cur = content.charCodeAt(i);
				if (cur === 92) {
					i += 2;
					continue;
				}
				if (cur === quote || cur === 10 || cur === 13) {
					i += 1;
					break;
				}
				i += 1;
			}
			continue;
		}

		// Match `url(` case-insensitively when not preceded by an identifier character.
		if (
			(ch === 117 || ch === 85) && // u / U
			i + 3 < len &&
			(content.charCodeAt(i + 1) === 114 || content.charCodeAt(i + 1) === 82) && // r / R
			(content.charCodeAt(i + 2) === 108 || content.charCodeAt(i + 2) === 76) && // l / L
			content.charCodeAt(i + 3) === 40 && // (
			(i === 0 || !isCssIdentChar(content.charCodeAt(i - 1)))
		) {
			let j = i + 4;
			while (j < len && isWhitespace(content.charCodeAt(j))) {
				j += 1;
			}
			if (j >= len) {
				break;
			}

			const startChar = content.charCodeAt(j);
			if (startChar === 34 || startChar === 39) {
				// Quoted URL: url("...") or url('...')
				const quote = startChar;
				const contentStart = j + 1;
				let k = contentStart;
				let closed = false;
				while (k < len) {
					const cur = content.charCodeAt(k);
					if (cur === 92) {
						k += 2;
						continue;
					}
					if (cur === quote) {
						closed = true;
						break;
					}
					if (cur === 10 || cur === 13) {
						break;
					}
					k += 1;
				}
				if (closed) {
					const contentEnd = k;
					let after = k + 1;
					while (after < len && isWhitespace(content.charCodeAt(after))) {
						after += 1;
					}
					if (after < len && content.charCodeAt(after) === 41) {
						let from = contentStart;
						let to = contentEnd;
						while (from < to && isWhitespace(content.charCodeAt(from))) {
							from += 1;
						}
						while (to > from && isWhitespace(content.charCodeAt(to - 1))) {
							to -= 1;
						}
						if (to > from) {
							references.push({ from, to, reference: content.slice(from, to) });
						}
						i = after + 1;
						continue;
					}
				}
				// Advance past the failed quoted scan (and its closing quote if present) so unclosed
				// or malformed `url("...` stays linear time and never misreads the closing quote.
				i = closed ? k + 1 : k;
				continue;
			}

			// Unquoted URL: scan token chars, allow trailing whitespace (including newlines) before ')'.
			let k = j;
			let tokenEnd = j;
			let depth = 0;
			let inTrailingWhitespace = false;
			let closed = false;
			while (k < len) {
				const cur = content.charCodeAt(k);
				if (cur === 92 && !inTrailingWhitespace) {
					k += 2;
					tokenEnd = Math.min(k, len);
					continue;
				}
				if (cur === 40 && !inTrailingWhitespace) {
					depth += 1;
					k += 1;
					tokenEnd = k;
					continue;
				}
				if (cur === 41) {
					if (depth === 0) {
						closed = true;
						break;
					}
					depth -= 1;
					k += 1;
					tokenEnd = k;
					continue;
				}
				if (isWhitespace(cur)) {
					if (depth === 0) {
						inTrailingWhitespace = true;
					}
					k += 1;
					continue;
				}
				if (inTrailingWhitespace) {
					// Non-whitespace after whitespace inside an unquoted url() is invalid.
					break;
				}
				k += 1;
				tokenEnd = k;
			}
			if (closed) {
				if (tokenEnd > j) {
					references.push({ from: j, to: tokenEnd, reference: content.slice(j, tokenEnd) });
				}
				i = k + 1;
				continue;
			}

			// Advance past the scanned characters so repeated unclosed `url(` stays linear time.
			i = Math.max(k, j);
			continue;
		}

		i += 1;
	}

	return references;
}
