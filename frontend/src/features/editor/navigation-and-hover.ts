import type { Extension, Text } from "@codemirror/state";
import { EditorView, hoverTooltip, type Tooltip } from "@codemirror/view";
import { defaultMarpThemeName } from "../../../../shared/marp-dialect.ts";
import { resolveIncludePath } from "../../../../shared/markdown-include.ts";
import { parseDirectiveComment } from "../../lib/directive-comment.ts";
import { isImageFileId } from "../../lib/file-types.ts";
import { resolveProjectFilePath } from "../../lib/project-file-path.ts";
import { projectFileUrl } from "../../lib/project-file-url.ts";
import { countMarpSlides } from "../../lib/slide-count.ts";
import type { ProjectTheme } from "../../lib/project-themes.ts";
import { MARP_DIRECTIVES } from "./completions.ts";
import { scanDocDeck } from "./deck-scan-cache.ts";

export type EditorReference =
	| {
			type: "image";
			from: number;
			to: number;
			reference: string;
			resolvedPath: string;
	  }
	| {
			type: "include";
			from: number;
			to: number;
			reference: string;
			resolvedPath: string;
			exists: boolean;
	  }
	| {
			type: "theme";
			from: number;
			to: number;
			themeName: string;
			fileId: string | null;
	  }
	| {
			type: "directive";
			from: number;
			to: number;
			name: string;
			detail: string;
			info: string;
	  };

export type EditorNavigationConfig = {
	projectId: string | null;
	documentId: string;
	fileKind: "markdown" | "css";
	projectFileIds: ReadonlySet<string>;
	projectThemes: readonly ProjectTheme[];
	onOpenFile?: (fileId: string) => void;
	onPreviewImage?: (fileId: string) => void;
};

// Keeps hovering responsive on lines such as embedded images.
const MAX_REFERENCE_DISTANCE = 2000;
const EXTERNAL_PROTOCOL_REGEX = /^[a-z][a-z\d+.-]*:/i;
const THEME_META_REGEX = /@theme\s+([\w-]+)/i;
const DIRECTIVE_MAP = new Map(MARP_DIRECTIVES.map((directive) => [directive.name, directive]));

export function findThemeFileId(
	themeName: string,
	projectThemes: readonly ProjectTheme[],
): string | null {
	for (const theme of projectThemes) {
		const explicit = THEME_META_REGEX.exec(theme.css)?.[1];
		const resolvedName = explicit ?? defaultMarpThemeName(theme.id);
		if (resolvedName === themeName) {
			return theme.id;
		}
	}
	return null;
}

function resolveLocalImagePath(
	documentId: string,
	rawReference: string,
	projectFileIds: ReadonlySet<string>,
): string | null {
	let cleaned = rawReference.trim();
	if (cleaned.startsWith("<") && cleaned.endsWith(">")) {
		cleaned = cleaned.slice(1, -1).trim();
	}
	if (!cleaned || cleaned.startsWith("//") || EXTERNAL_PROTOCOL_REGEX.test(cleaned)) {
		return null;
	}
	const suffix = cleaned.search(/[?#]/);
	if (suffix !== -1) {
		cleaned = cleaned.slice(0, suffix);
	}
	try {
		cleaned = decodeURIComponent(cleaned);
	} catch {
		// Keep literal path if percent-encoding is malformed.
	}
	const resolved = resolveProjectFilePath(documentId, cleaned);
	if (!resolved || !projectFileIds.has(resolved) || !isImageFileId(resolved)) {
		return null;
	}
	return resolved;
}

function findImageInLine(
	lineText: string,
	lineFrom: number,
	pos: number,
	documentId: string,
	kind: "markdown" | "css",
	projectFileIds: ReadonlySet<string>,
): EditorReference | null {
	const patterns =
		kind === "css"
			? [/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]+))\s*\)/gi]
			: [
					/!\[[^\]]*\]\(\s*(?:<([^>]+)>|([^\s)]+))/g,
					/<img\b[^>]*?\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi,
					/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]+))\s*\)/gi,
				];

	for (const pattern of patterns) {
		for (const match of lineText.matchAll(pattern)) {
			const reference = match[1] ?? match[2] ?? match[3] ?? "";
			if (!reference || match.index === undefined) {
				continue;
			}
			const refOffset = match.index + match[0].lastIndexOf(reference);
			const from = lineFrom + refOffset;
			const to = from + reference.length;
			if (pos < from || pos > to) {
				continue;
			}
			const resolvedPath = resolveLocalImagePath(documentId, reference, projectFileIds);
			if (resolvedPath) {
				return { type: "image", from, to, reference, resolvedPath };
			}
		}
	}

	return null;
}

function findFrontmatterEndOffset(content: string): number {
	const firstEnd = content.indexOf("\n");
	if (firstEnd === -1) {
		return 0;
	}
	if (content.slice(0, firstEnd).trim() !== "---") {
		return 0;
	}
	let offset = firstEnd + 1;
	while (offset <= content.length) {
		const nextEnd = content.indexOf("\n", offset);
		const lineEnd = nextEnd === -1 ? content.length : nextEnd;
		const trimmed = content.slice(offset, lineEnd).trim();
		if (trimmed === "---" || trimmed === "...") {
			return offset;
		}
		if (nextEnd === -1) {
			break;
		}
		offset = nextEnd + 1;
	}
	return 0;
}

function findEditorReferenceInLine(
	lineText: string,
	lineStart: number,
	pos: number,
	inFrontmatter: boolean,
	documentId: string,
	kind: "markdown" | "css",
	projectFileIds: ReadonlySet<string>,
	projectThemes: readonly ProjectTheme[],
): EditorReference | null {
	const relPos = pos - lineStart;
	const sliceStart = Math.max(0, relPos - MAX_REFERENCE_DISTANCE);
	const sliceEnd = Math.min(lineText.length, relPos + MAX_REFERENCE_DISTANCE);
	const imageRef = findImageInLine(
		lineText.slice(sliceStart, sliceEnd),
		lineStart + sliceStart,
		pos,
		documentId,
		kind,
		projectFileIds,
	);
	if (imageRef) {
		return imageRef;
	}

	if (kind === "css") {
		return null;
	}

	const comment = parseDirectiveComment(lineText);
	if (
		comment?.key === "@include" &&
		comment.value &&
		pos >= lineStart + comment.from &&
		pos <= lineStart + comment.to
	) {
		const from = lineStart + comment.valueFrom;
		const resolvedPath = resolveIncludePath(documentId, comment.value) ?? "";
		return {
			type: "include",
			from,
			to: from + comment.value.length,
			reference: comment.value,
			resolvedPath,
			exists: projectFileIds.has(resolvedPath),
		};
	}

	if (inFrontmatter) {
		const fmMatch = /^([a-zA-Z][\w-]*)(\s*:\s*)([^]*)$/.exec(lineText);
		if (fmMatch) {
			const [, key, sep, rawValue] = fmMatch;
			const keyFrom = lineStart;
			const keyTo = keyFrom + key.length;
			if (pos >= keyFrom && pos <= keyTo) {
				const directive = DIRECTIVE_MAP.get(key);
				if (directive) {
					return {
						type: "directive",
						from: keyFrom,
						to: keyTo,
						name: directive.name,
						detail: directive.detail,
						info: directive.info,
					};
				}
			}

			if (key === "theme") {
				const valueFrom = lineStart + key.length + sep.length;
				const trimmed = rawValue.trim().replace(/^["']|["']$/g, "");
				const valueTo = valueFrom + rawValue.trimEnd().length;
				if (trimmed && pos >= valueFrom && pos <= valueTo) {
					return {
						type: "theme",
						from: valueFrom,
						to: valueTo,
						themeName: trimmed,
						fileId: findThemeFileId(trimmed, projectThemes),
					};
				}
			}
		}
	}

	if (comment) {
		const { underscore, key, value } = comment;
		const keyFrom = lineStart + comment.keyFrom - underscore.length;
		const keyTo = lineStart + comment.keyFrom + key.length;
		if (pos >= keyFrom && pos <= keyTo) {
			const directive = DIRECTIVE_MAP.get(key);
			if (directive) {
				return {
					type: "directive",
					from: keyFrom,
					to: keyTo,
					name: `${underscore}${directive.name}`,
					detail: directive.detail,
					info: directive.info,
				};
			}
		}

		if (key === "theme") {
			const valueFrom = lineStart + comment.valueFrom;
			const trimmed = value.replace(/^["']|["']$/g, "");
			const valueTo = valueFrom + value.length;
			if (trimmed && pos >= valueFrom && pos <= valueTo) {
				return {
					type: "theme",
					from: valueFrom,
					to: valueTo,
					themeName: trimmed,
					fileId: findThemeFileId(trimmed, projectThemes),
				};
			}
		}
	}

	return null;
}

export function findEditorReferenceAt(
	content: string,
	pos: number,
	documentId: string,
	kind: "markdown" | "css",
	projectFileIds: ReadonlySet<string>,
	projectThemes: readonly ProjectTheme[],
): EditorReference | null {
	const lineStart = content.lastIndexOf("\n", Math.max(0, pos - 1)) + 1;
	const rawLineEnd = content.indexOf("\n", pos);
	const lineEnd = rawLineEnd === -1 ? content.length : rawLineEnd;
	const lineText = content.slice(lineStart, lineEnd);
	const fmClosingStart = kind === "markdown" ? findFrontmatterEndOffset(content) : 0;
	const inFrontmatter = fmClosingStart > 0 && lineStart > 0 && lineStart < fmClosingStart;

	return findEditorReferenceInLine(
		lineText,
		lineStart,
		pos,
		inFrontmatter,
		documentId,
		kind,
		projectFileIds,
		projectThemes,
	);
}

function findEditorReferenceAtDoc(
	doc: Text,
	pos: number,
	documentId: string,
	kind: "markdown" | "css",
	projectFileIds: ReadonlySet<string>,
	projectThemes: readonly ProjectTheme[],
): EditorReference | null {
	const line = doc.lineAt(pos);
	let inFrontmatter = false;
	if (kind === "markdown" && line.number > 1 && doc.line(1).text.trim() === "---") {
		const scan = scanDocDeck(doc);
		inFrontmatter = scan.contentLineIndex > 0 && line.number < scan.contentLineIndex;
	}

	return findEditorReferenceInLine(
		line.text,
		line.from,
		pos,
		inFrontmatter,
		documentId,
		kind,
		projectFileIds,
		projectThemes,
	);
}

function isNavigableReference(reference: EditorReference | null): boolean {
	if (!reference) {
		return false;
	}
	if (reference.type === "image") {
		return true;
	}
	if (reference.type === "include") {
		return reference.exists;
	}
	if (reference.type === "theme") {
		return reference.fileId !== null;
	}
	return false;
}

function createTooltipCard(
	title: string,
	subtitle?: string,
): {
	root: HTMLDivElement;
	body: HTMLDivElement;
} {
	const root = document.createElement("div");
	root.className = "cm-marp-hover";

	const header = document.createElement("div");
	header.className = "cm-marp-hover-header";

	const titleEl = document.createElement("span");
	titleEl.className = "cm-marp-hover-title";
	titleEl.textContent = title;
	header.appendChild(titleEl);

	if (subtitle) {
		const subtitleEl = document.createElement("span");
		subtitleEl.className = "cm-marp-hover-subtitle";
		subtitleEl.textContent = subtitle;
		header.appendChild(subtitleEl);
	}

	root.appendChild(header);

	const body = document.createElement("div");
	body.className = "cm-marp-hover-body";
	root.appendChild(body);
	return { root, body };
}

export function editorHoverAndNavigationExtension(
	getConfig: () => EditorNavigationConfig,
): Extension[] {
	const includePreviewCache = new Map<string, { slides: number; snippet: string }>();

	const tooltipExtension = hoverTooltip(
		(view, pos): Tooltip | null => {
			const config = getConfig();
			const reference = findEditorReferenceAtDoc(
				view.state.doc,
				pos,
				config.documentId,
				config.fileKind,
				config.projectFileIds,
				config.projectThemes,
			);
			if (!reference) {
				return null;
			}

			if (reference.type === "directive") {
				return {
					pos: reference.from,
					end: reference.to,
					above: true,
					create() {
						const { root, body } = createTooltipCard(reference.name, reference.detail);
						const desc = document.createElement("p");
						desc.className = "cm-marp-hover-text";
						desc.textContent = reference.info;
						body.appendChild(desc);
						return { dom: root };
					},
				};
			}

			if (reference.type === "theme") {
				return {
					pos: reference.from,
					end: reference.to,
					above: true,
					create() {
						const { root, body } = createTooltipCard(
							reference.themeName,
							reference.fileId ? "Project theme" : "Built-in theme",
						);
						const desc = document.createElement("p");
						desc.className = "cm-marp-hover-text";
						desc.textContent = reference.fileId
							? `Defined in ${reference.fileId} · ⌘/Ctrl+Click to open`
							: "Built-in Marp theme";
						body.appendChild(desc);
						return { dom: root };
					},
				};
			}

			if (reference.type === "image") {
				if (!config.projectId) {
					return null;
				}
				const imageUrl = projectFileUrl(config.projectId, reference.resolvedPath);
				return {
					pos: reference.from,
					end: reference.to,
					above: true,
					create() {
						const { root, body } = createTooltipCard(reference.resolvedPath, "Image");
						const img = document.createElement("img");
						img.src = imageUrl;
						img.alt = reference.resolvedPath;
						img.className = "cm-marp-hover-image";
						const meta = document.createElement("p");
						meta.className = "cm-marp-hover-hint";
						meta.textContent = "⌘/Ctrl+Click to inspect";
						img.addEventListener("load", () => {
							if (img.naturalWidth && img.naturalHeight) {
								meta.textContent = `${img.naturalWidth} × ${img.naturalHeight} · ⌘/Ctrl+Click to inspect`;
							}
						});
						body.appendChild(img);
						body.appendChild(meta);
						return { dom: root };
					},
				};
			}

			if (reference.type === "include") {
				if (!config.projectId || !reference.exists) {
					return null;
				}
				const fileUrl = projectFileUrl(config.projectId, reference.resolvedPath);
				return {
					pos: reference.from,
					end: reference.to,
					above: true,
					create() {
						const { root, body } = createTooltipCard(reference.resolvedPath, "Markdown include");
						const pre = document.createElement("pre");
						pre.className = "cm-marp-hover-snippet";
						const hint = document.createElement("p");
						hint.className = "cm-marp-hover-hint";

						let controller: AbortController | null = null;
						const cached = includePreviewCache.get(reference.resolvedPath);
						if (cached) {
							pre.textContent = cached.snippet;
							hint.textContent = `${cached.slides} ${cached.slides === 1 ? "slide" : "slides"} · ⌘/Ctrl+Click to open`;
						} else {
							pre.textContent = "Loading preview…";
							hint.textContent = "⌘/Ctrl+Click to open";
							controller = new AbortController();
							const { signal } = controller;
							const loadPreview = async () => {
								try {
									const response = await fetch(fileUrl, { signal, cache: "no-store" });
									if (!response.ok) {
										pre.textContent = "Could not load file preview.";
										return;
									}
									const text = await response.text();
									const slides = countMarpSlides(text);
									const allLines = text.split(/\r?\n/);
									const snippet =
										allLines.slice(0, 6).join("\n") + (allLines.length > 6 ? "\n…" : "");
									includePreviewCache.set(reference.resolvedPath, { slides, snippet });
									pre.textContent = snippet || "(empty file)";
									hint.textContent = `${slides} ${slides === 1 ? "slide" : "slides"} · ⌘/Ctrl+Click to open`;
								} catch {
									// Ignore aborted or transient fetch errors on hover.
								}
							};
							void loadPreview();
						}

						body.appendChild(pre);
						body.appendChild(hint);
						return {
							dom: root,
							destroy() {
								controller?.abort();
							},
						};
					},
				};
			}

			return null;
		},
		{ hoverTime: 250 },
	);

	const navigationHandlers = EditorView.domEventHandlers({
		mousemove(event, view) {
			if (!event.metaKey && !event.ctrlKey) {
				view.contentDOM.classList.remove("cm-mod-link-hover");
				return false;
			}
			const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
			if (pos === null) {
				view.contentDOM.classList.remove("cm-mod-link-hover");
				return false;
			}
			const config = getConfig();
			const reference = findEditorReferenceAtDoc(
				view.state.doc,
				pos,
				config.documentId,
				config.fileKind,
				config.projectFileIds,
				config.projectThemes,
			);
			view.contentDOM.classList.toggle("cm-mod-link-hover", isNavigableReference(reference));
			return false;
		},
		keyup(event, view) {
			if (event.key === "Meta" || event.key === "Control") {
				view.contentDOM.classList.remove("cm-mod-link-hover");
			}
			return false;
		},
		blur(_event, view) {
			view.contentDOM.classList.remove("cm-mod-link-hover");
			return false;
		},
		mousedown(event, view) {
			if (event.button !== 0 || (!event.metaKey && !event.ctrlKey)) {
				return false;
			}
			const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
			if (pos === null) {
				return false;
			}
			const config = getConfig();
			const reference = findEditorReferenceAtDoc(
				view.state.doc,
				pos,
				config.documentId,
				config.fileKind,
				config.projectFileIds,
				config.projectThemes,
			);
			if (!reference) {
				return false;
			}

			if (reference.type === "include" && reference.exists && config.onOpenFile) {
				event.preventDefault();
				config.onOpenFile(reference.resolvedPath);
				return true;
			}
			if (reference.type === "theme" && reference.fileId && config.onOpenFile) {
				event.preventDefault();
				config.onOpenFile(reference.fileId);
				return true;
			}
			if (reference.type === "image" && config.onPreviewImage) {
				event.preventDefault();
				config.onPreviewImage(reference.resolvedPath);
				return true;
			}
			return false;
		},
	});

	return [tooltipExtension, navigationHandlers];
}
