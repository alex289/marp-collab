import type { Diagnostic } from "@codemirror/lint";
import { Text } from "@codemirror/state";
import { BUILTIN_TRANSITIONS, parseTransitionDirective } from "../../lib/marp-transition.ts";
import { resolveProjectFilePath } from "../../lib/project-file-path.ts";
import { closesFence, getFence, scanDeck, type Fence } from "../../lib/slide-count.ts";
import type { ProjectTheme } from "../../lib/project-themes.ts";

export type MarpDiagnosticFix = {
	name: string;
	from: number;
	to: number;
	insert: string;
};

export type MarpDiagnosticItem = {
	from: number;
	to: number;
	severity: "warning" | "info";
	source: string;
	message: string;
	fix?: MarpDiagnosticFix;
};

export type MarpDiagnosticConfig = {
	documentId: string;
	projectFileIds: ReadonlySet<string>;
	themeNames: readonly string[];
	projectThemes: readonly ProjectTheme[];
};

const KNOWN_FRONTMATTER_KEYS = [
	"marp",
	"theme",
	"size",
	"math",
	"lang",
	"tailwind",
	"headingDivider",
	"style",
	"paginate",
	"header",
	"footer",
	"class",
	"color",
	"backgroundColor",
	"backgroundImage",
	"backgroundPosition",
	"backgroundRepeat",
	"backgroundSize",
	"transition",
	"title",
	"description",
	"author",
	"keywords",
	"url",
	"image",
	"html",
];

const MARP_SPECIFIC_KEYS = new Set([
	"theme",
	"size",
	"math",
	"tailwind",
	"headingDivider",
	"paginate",
	"header",
	"footer",
	"backgroundColor",
	"backgroundImage",
	"backgroundPosition",
	"backgroundRepeat",
	"backgroundSize",
	"transition",
]);

const KNOWN_COMMENT_DIRECTIVES = [
	"paginate",
	"header",
	"footer",
	"class",
	"color",
	"backgroundColor",
	"backgroundImage",
	"backgroundPosition",
	"backgroundRepeat",
	"backgroundSize",
	"transition",
	"theme",
	"size",
	"math",
	"lang",
	"tailwind",
	"headingDivider",
	"style",
];

const MARP_COLLAB_COMMENT_KEYS = new Set(["presenter", "demo", "section", "@include"]);
const KEYFRAME_TRANSITION_REGEX =
	/@keyframes\s+marp-(?:(?:outgoing|incoming)-)?transition-(?:backward-)?([\w-]+)/g;

function levenshtein(a: string, b: string): number {
	const left = a.toLowerCase();
	const right = b.toLowerCase();
	const rows = left.length + 1;
	const cols = right.length + 1;
	const dp = Array.from({ length: rows }, () => Array.from({ length: cols }, () => 0));

	for (let i = 0; i < rows; i += 1) {
		dp[i][0] = i;
	}
	for (let j = 0; j < cols; j += 1) {
		dp[0][j] = j;
	}

	for (let i = 1; i < rows; i += 1) {
		for (let j = 1; j < cols; j += 1) {
			const cost = left[i - 1] === right[j - 1] ? 0 : 1;
			dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
		}
	}

	return dp[rows - 1][cols - 1];
}

function findClosestMatch(
	input: string,
	candidates: readonly string[],
	maxDistance = 2,
): string | null {
	let best: string | null = null;
	let bestDistance = maxDistance + 1;
	for (const candidate of candidates) {
		const distance = levenshtein(input, candidate);
		if (distance < bestDistance) {
			bestDistance = distance;
			best = candidate;
		}
	}
	return best;
}

function extractCustomTransitions(
	markdown: string,
	projectThemes: readonly ProjectTheme[],
): Set<string> {
	const names = new Set<string>();
	for (const source of [markdown, ...projectThemes.map((theme) => theme.css)]) {
		KEYFRAME_TRANSITION_REGEX.lastIndex = 0;
		let match = KEYFRAME_TRANSITION_REGEX.exec(source);
		while (match) {
			if (match[1]) {
				names.add(match[1]);
			}
			match = KEYFRAME_TRANSITION_REGEX.exec(source);
		}
	}
	return names;
}

function stripQuotes(raw: string): string {
	const trimmed = raw.trim();
	if (
		(trimmed.startsWith('"') && trimmed.endsWith('"')) ||
		(trimmed.startsWith("'") && trimmed.endsWith("'"))
	) {
		return trimmed.slice(1, -1).trim();
	}
	return trimmed;
}

export function findMarpDiagnostics(
	content: string,
	config: MarpDiagnosticConfig,
): MarpDiagnosticItem[] {
	const diagnostics: MarpDiagnosticItem[] = [];
	const doc = Text.of(content.split("\n"));
	const scan = scanDeck(content);
	const knownFrontmatterSet = new Set(KNOWN_FRONTMATTER_KEYS);
	const knownCommentSet = new Set(KNOWN_COMMENT_DIRECTIVES);
	const knownThemes = new Set(["default", "gaia", "uncover", ...config.themeNames]);
	const allThemeList = Array.from(knownThemes);
	const customTransitions = extractCustomTransitions(content, config.projectThemes);
	const knownTransitions = new Set<string>([...BUILTIN_TRANSITIONS, ...customTransitions]);
	const allTransitionList = Array.from(knownTransitions);

	const validateDirectiveValue = (
		key: string,
		rawValue: string,
		valueFrom: number,
		valueTo: number,
	) => {
		const cleaned = stripQuotes(rawValue);
		if (!cleaned) {
			return;
		}

		if (key === "theme" && config.themeNames.length > 0 && !knownThemes.has(cleaned)) {
			const suggestion = findClosestMatch(cleaned, allThemeList);
			diagnostics.push({
				from: valueFrom,
				to: valueTo,
				severity: "warning",
				source: "Marp",
				message: suggestion
					? `Unknown theme "${cleaned}". Did you mean "${suggestion}"?`
					: `Unknown theme "${cleaned}".`,
				fix: suggestion
					? {
							name: `Use "${suggestion}"`,
							from: valueFrom,
							to: valueTo,
							insert: suggestion,
						}
					: undefined,
			});
		}

		if (key === "transition") {
			const parsed = parseTransitionDirective(cleaned);
			if (parsed && !knownTransitions.has(parsed.name)) {
				const suggestion = findClosestMatch(parsed.name, allTransitionList);
				const nameEnd = valueFrom + parsed.name.length;
				diagnostics.push({
					from: valueFrom,
					to: Math.min(valueTo, nameEnd),
					severity: "warning",
					source: "Marp",
					message: suggestion
						? `Unknown transition "${parsed.name}". Did you mean "${suggestion}"?`
						: `Unknown transition "${parsed.name}".`,
					fix: suggestion
						? {
								name: `Use "${suggestion}"`,
								from: valueFrom,
								to: Math.min(valueTo, nameEnd),
								insert: suggestion,
							}
						: undefined,
				});
			}
		}
	};

	if (scan.contentLineIndex > 0) {
		let hasMarpKey = false;
		let hasMarpSpecificKey = false;

		for (let lineNumber = 2; lineNumber < scan.contentLineIndex; lineNumber += 1) {
			const line = doc.line(lineNumber);
			if (/^\s*#/.test(line.text) || /^\s+/.test(line.text)) {
				continue;
			}
			const match = /^([a-zA-Z][\w-]*)(\s*:\s*)(.*)$/.exec(line.text);
			if (!match) {
				continue;
			}
			const [, key, separator, rawValue] = match;
			if (key === "marp") {
				hasMarpKey = true;
			}
			if (MARP_SPECIFIC_KEYS.has(key)) {
				hasMarpSpecificKey = true;
			}

			if (!knownFrontmatterSet.has(key)) {
				const suggestion = key.length >= 3 ? findClosestMatch(key, KNOWN_FRONTMATTER_KEYS) : null;
				if (suggestion && suggestion !== key) {
					diagnostics.push({
						from: line.from,
						to: line.from + key.length,
						severity: "warning",
						source: "Marp",
						message: `Unknown Marp directive "${key}". Did you mean "${suggestion}"?`,
						fix: {
							name: `Replace with "${suggestion}"`,
							from: line.from,
							to: line.from + key.length,
							insert: suggestion,
						},
					});
				}
				continue;
			}

			const valueStart = line.from + key.length + separator.length;
			const trimmedValue = rawValue.trimEnd();
			if (trimmedValue.length > 0) {
				validateDirectiveValue(key, trimmedValue, valueStart, valueStart + trimmedValue.length);
			}
		}

		if (hasMarpSpecificKey && !hasMarpKey) {
			const openingLine = doc.line(1);
			diagnostics.push({
				from: openingLine.from,
				to: openingLine.to,
				severity: "info",
				source: "Marp",
				message: 'Frontmatter uses Marp directives without "marp: true".',
				fix: {
					name: "Add marp: true",
					from: openingLine.to,
					to: openingLine.to,
					insert: "\nmarp: true",
				},
			});
		}
	}

	let fence: Fence | null = null;
	for (let lineNumber = scan.contentLineIndex + 1; lineNumber <= doc.lines; lineNumber += 1) {
		const line = doc.line(lineNumber);
		if (fence) {
			if (closesFence(line.text, fence)) {
				fence = null;
			}
			continue;
		}
		const nextFence = getFence(line.text);
		if (nextFence) {
			fence = nextFence;
			continue;
		}

		const includeMatch = /^(\s*<!--\s*@include:\s*)(.*?)(\s*-->\s*)$/.exec(line.text);
		if (includeMatch) {
			const rawPath = includeMatch[2].trim();
			const pathStart = line.from + includeMatch[1].length;
			const pathEnd = pathStart + includeMatch[2].trimEnd().length;
			const resolvedPath = rawPath ? resolveProjectFilePath(config.documentId, rawPath) : "";
			if (!resolvedPath || !config.projectFileIds.has(resolvedPath)) {
				diagnostics.push({
					from: pathStart,
					to: Math.max(pathStart + 1, pathEnd),
					severity: "warning",
					source: "Marp Collab",
					message: `Included file not found in project: ${resolvedPath || rawPath}`,
				});
			} else if (!resolvedPath.toLowerCase().endsWith(".md")) {
				diagnostics.push({
					from: pathStart,
					to: Math.max(pathStart + 1, pathEnd),
					severity: "warning",
					source: "Marp Collab",
					message: `Includes must target a Markdown (.md) file: ${resolvedPath}`,
				});
			}
			continue;
		}

		const directiveComment = /^(\s*<!--\s*)(_?)([a-zA-Z][\w-]*)(\s*:\s*)(.*?)(\s*-->\s*)$/.exec(
			line.text,
		);
		if (!directiveComment) {
			continue;
		}
		const [, prefix, underscore, key, separator, rawValue] = directiveComment;
		const lowerKey = key.toLowerCase();
		if (MARP_COLLAB_COMMENT_KEYS.has(lowerKey)) {
			continue;
		}

		const keyStart = line.from + prefix.length + underscore.length;
		if (knownCommentSet.has(key)) {
			const valueStart = keyStart + key.length + separator.length;
			const trimmedValue = rawValue.trimEnd();
			if (trimmedValue.length > 0) {
				validateDirectiveValue(key, trimmedValue, valueStart, valueStart + trimmedValue.length);
			}
			continue;
		}

		// Only flag comment typos when prefixed with `_` (explicit spot directive) or very close single-token key.
		const maxDistance = underscore ? 2 : 1;
		const suggestion =
			key.length >= 4 ? findClosestMatch(key, KNOWN_COMMENT_DIRECTIVES, maxDistance) : null;
		if (suggestion && suggestion !== key) {
			diagnostics.push({
				from: keyStart,
				to: keyStart + key.length,
				severity: "warning",
				source: "Marp",
				message: `Unknown Marp directive "${underscore}${key}". Did you mean "${underscore}${suggestion}"?`,
				fix: {
					name: `Replace with "${underscore}${suggestion}"`,
					from: keyStart,
					to: keyStart + key.length,
					insert: suggestion,
				},
			});
		}
	}

	return diagnostics;
}

export function toCodeMirrorDiagnostics(items: MarpDiagnosticItem[]): Diagnostic[] {
	return items.map((item) => ({
		from: item.from,
		to: item.to,
		severity: item.severity,
		source: item.source,
		message: item.message,
		actions: item.fix
			? [
					{
						name: item.fix.name,
						apply(view) {
							if (view.state.readOnly || !item.fix) {
								return;
							}
							view.dispatch({
								changes: {
									from: item.fix.from,
									to: item.fix.to,
									insert: item.fix.insert,
								},
							});
						},
					},
				]
			: undefined,
	}));
}
