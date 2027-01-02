import {
	forwardRef,
	useCallback,
	useEffect,
	useImperativeHandle,
	useMemo,
	useRef,
	useState,
} from "react";
import { Compartment, EditorState, Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { indentWithTab } from "@codemirror/commands";
import { css } from "@codemirror/lang-css";
import { syntaxTree } from "@codemirror/language";
import { forceLinting, linter, lintGutter, type Diagnostic } from "@codemirror/lint";
import type { Awareness } from "y-protocols/awareness.js";
import * as Y from "yjs";
import { yCollab, yUndoManagerKeymap } from "y-codemirror.next";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardFooter } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { FileText, Loader2Icon, Maximize2, WandSparkles, WrapText } from "lucide-react";
import { useTheme } from "./theme-provider";
import { vsCodeLight } from "@fsegurai/codemirror-theme-vscode-light";
import { vsCodeDark } from "@fsegurai/codemirror-theme-vscode-dark";
import { toast } from "sonner";
import { useHotkey } from "@tanstack/react-hotkeys";
import { findMissingAssetReferences } from "@/lib/asset-diagnostics";
import { loadTailwindCatalog } from "@/lib/marp";
import { isCssFileId } from "@/lib/file-types";
import { computeTextChanges } from "@/lib/text-changes";
import { cn } from "@/lib/utils";
import type { DeckFile } from "@/lib/types";
import type { ProjectTheme } from "@/lib/project-themes";
import {
	createEditorCompletionSource,
	type EditorCompletionConfig,
} from "@/features/editor/completions";
import { countWordsInDoc, scanDocDeck } from "@/features/editor/deck-scan-cache";
import {
	setSlideStarts,
	slideDividers,
	slideDividersMatch,
} from "@/features/editor/slide-dividers";
import { basicSetup } from "@/features/editor/basic-setup";
import { createEditorEnhancements, setFocusDimming } from "@/features/editor/enhancements";
import { findMarpDiagnostics, toCodeMirrorDiagnostics } from "@/features/editor/marp-diagnostics";
import { marpMarkdown } from "@/features/editor/language";

type EditorPaneProps = {
	projectId?: string | null;
	label: string | null;
	fileId: string | null;
	slideStarts?: readonly number[];
	projectFileIds: readonly string[];
	files: DeckFile[];
	themeNames: string[];
	projectThemes: ProjectTheme[];
	yText: Y.Text | null;
	awareness: Awareness | null;
	undoManager: Y.UndoManager | null;
	readOnly: boolean;
	onUploadImages?: (files: File[]) => Promise<MarkdownImageUploadResult>;
	onOpenFile?: (fileId: string) => void;
	onPreviewImage?: (fileId: string) => void;
	initialPosition?: { file: string; line: number };
	onCursorLineChange?: (line: number) => void;
};

export type MarkdownImageUploadResult = {
	images: Array<{ alt: string; path: string }>;
	failures: string[];
};

export type EditorPaneHandle = {
	jumpToLine: (line: number, focus?: boolean) => void;
	jumpToOffset: (offset: number) => void;
};

type EditorStats = {
	chars: number;
	words: number;
	cursorLine: number;
	cursorColumn: number;
	slides: number;
};

const emptyStats: EditorStats = {
	chars: 0,
	words: 0,
	cursorLine: 1,
	cursorColumn: 1,
	slides: 0,
};

function getCursorPosition(view: EditorView): { cursorLine: number; cursorColumn: number } {
	const doc = view.state.doc;
	const cursor = view.state.selection.main.head;
	const cursorLine = doc.lineAt(cursor);
	return {
		cursorLine: cursorLine.number,
		cursorColumn: cursor - cursorLine.from + 1,
	};
}

function getEditorStats(view: EditorView, countSlides: boolean): EditorStats {
	const doc = view.state.doc;
	const { cursorLine, cursorColumn } = getCursorPosition(view);
	return {
		chars: doc.length,
		words: countWordsInDoc(doc),
		cursorLine,
		cursorColumn,
		slides: countSlides ? scanDocDeck(doc).dividerLineIndices.length + 1 : 0,
	};
}

let prettierModulesPromise: Promise<{
	prettier: typeof import("prettier/standalone");
	markdown: typeof import("prettier/plugins/markdown");
	postcss: typeof import("prettier/plugins/postcss");
}> | null = null;

async function importPrettierModules() {
	const [prettier, markdownPlugin, postcssPlugin] = await Promise.all([
		import("prettier/standalone"),
		import("prettier/plugins/markdown"),
		import("prettier/plugins/postcss"),
	]);
	return { prettier, markdown: markdownPlugin, postcss: postcssPlugin };
}

function loadPrettierModules() {
	if (!prettierModulesPromise) {
		prettierModulesPromise = importPrettierModules();
	}
	return prettierModulesPromise;
}

const editorTheme = EditorView.theme({
	// Inherit the editor font instead of the plain monospace from CodeMirror's base theme.
	".cm-scroller": { fontFamily: "inherit", lineHeight: "1.65" },
	".cm-content": { padding: "16px 12px 16px 0" },
	".cm-line": { padding: "0 4px 0 6px" },
	".cm-slide-divider": {
		color: "var(--muted-foreground)",
		backgroundImage: "linear-gradient(var(--border), var(--border))",
		backgroundRepeat: "no-repeat",
		backgroundPosition: "42px center",
		backgroundSize: "calc(100% - 126px) 1px",
	},
	".cm-slide-divider::after": {
		content: "attr(data-slide)",
		float: "right",
		fontSize: "12px",
		lineHeight: "23px",
		color: "var(--muted-foreground)",
		pointerEvents: "none",
	},
	"&": {
		height: "100%",
		fontFamily: "'Geist Mono Variable', monospace",
		fontSize: "14px",
		backgroundColor: "var(--card)",
		color: "var(--card-foreground)",
	},
	".cm-gutters": {
		borderRight: "none",
		background: "transparent",
		color: "color-mix(in oklab, var(--muted-foreground) 70%, transparent)",
		paddingLeft: "4px",
		paddingRight: "0",
	},
	".cm-lineNumbers .cm-gutterElement": {
		padding: "0 4px 0 6px",
		minWidth: "20px",
	},
	".cm-foldGutter .cm-gutterElement": {
		padding: "0 2px",
	},
	".cm-gutter-lint": {
		width: "12px",
	},
	".cm-gutter-lint .cm-gutterElement": {
		padding: "0",
		display: "flex",
		alignItems: "center",
		justifyContent: "center",
	},
	".cm-lint-marker": {
		width: "10px",
		height: "10px",
	},
	".cm-activeLine": {
		backgroundColor: "color-mix(in oklab, var(--primary) 7%, transparent)",
	},
	".cm-activeLineGutter": {
		backgroundColor: "color-mix(in oklab, var(--primary) 10%, transparent) !important",
		color: "var(--foreground)",
	},
	".cm-cursor": {
		borderLeftColor: "var(--primary)",
	},
	".cm-selectionBackground, &.cm-focused .cm-selectionBackground": {
		backgroundColor: "color-mix(in oklab, var(--primary) 24%, transparent)",
	},
	".cm-matchingBracket, .cm-nonmatchingBracket": {
		backgroundColor: "color-mix(in oklab, var(--primary) 14%, transparent)",
		outline: "1px solid color-mix(in oklab, var(--primary) 42%, transparent)",
	},
	".cm-foldPlaceholder": {
		border: "1px solid var(--border)",
		backgroundColor: "var(--muted)",
		color: "var(--muted-foreground)",
	},
	"&.cm-focused": {
		outline: "none",
	},
	".cm-ySelectionInfo": {
		fontFamily: "'Geist Variable', monospace",
	},
	".cm-panels": {
		color: "var(--card-foreground)",
		backgroundColor: "var(--card)",
	},
	".cm-panels-top": {
		borderBottom: "1px solid var(--border)",
	},
	".cm-panels-bottom": {
		borderTop: "1px solid var(--border)",
	},
	".cm-panel.cm-search": {
		padding: "8px 12px",
		fontFamily: "'Geist Variable', sans-serif",
		fontSize: "12px",
	},
	".cm-panel.cm-search label": {
		display: "inline-flex",
		alignItems: "center",
		gap: "4px",
		color: "var(--muted-foreground)",
	},
	".cm-panel.cm-search input[type=checkbox]": {
		accentColor: "var(--primary)",
	},
	".cm-panel.cm-search .cm-textfield": {
		border: "1px solid var(--border)",
		borderRadius: "var(--radius-sm)",
		backgroundColor: "var(--background)",
		color: "var(--foreground)",
		padding: "3px 6px",
		outline: "none",
	},
	".cm-panel.cm-search .cm-textfield:focus": {
		borderColor: "var(--ring)",
		boxShadow: "0 0 0 3px color-mix(in oklab, var(--ring) 30%, transparent)",
	},
	".cm-panel.cm-search .cm-button": {
		border: "1px solid var(--border)",
		borderRadius: "var(--radius-sm)",
		backgroundColor: "var(--secondary)",
		color: "var(--secondary-foreground)",
		backgroundImage: "none",
		padding: "3px 8px",
		cursor: "pointer",
	},
	".cm-panel.cm-search .cm-button:hover": {
		backgroundColor: "color-mix(in oklab, var(--secondary) 80%, var(--foreground) 10%)",
	},
	".cm-panel.cm-search [name=close]": {
		color: "var(--muted-foreground)",
		fontSize: "16px",
		cursor: "pointer",
	},
	".cm-panel.cm-search [name=close]:hover": {
		color: "var(--foreground)",
	},
	".cm-searchMatch": {
		backgroundColor: "color-mix(in oklab, var(--primary) 24%, transparent)",
	},
	".cm-searchMatch-selected": {
		backgroundColor: "color-mix(in oklab, var(--primary) 45%, transparent)",
	},
	".cm-tooltip-autocomplete": {
		border: "1px solid var(--border)",
		borderRadius: "var(--radius-md)",
		backgroundColor: "var(--popover)",
		color: "var(--popover-foreground)",
		boxShadow: "var(--shadow-lg)",
		fontFamily: "'Geist Variable', sans-serif",
		overflow: "hidden",
	},
	".cm-tooltip-autocomplete > ul": {
		fontFamily: "inherit",
		maxHeight: "min(320px, 40vh)",
	},
	".cm-tooltip-autocomplete > ul > li": {
		padding: "4px 8px",
	},
	".cm-tooltip-autocomplete > ul > li[aria-selected]": {
		backgroundColor: "color-mix(in oklab, var(--primary) 30%, var(--popover))",
		color: "var(--accent-foreground)",
	},
	".cm-completionLabel": {
		fontFamily: "'Geist Mono Variable', monospace",
	},
	".cm-completionDetail": {
		color: "var(--muted-foreground)",
		fontStyle: "normal",
		marginLeft: "12px",
	},
	".cm-completionInfo": {
		border: "1px solid var(--border)",
		borderRadius: "var(--radius-md)",
		backgroundColor: "var(--popover)",
		color: "var(--popover-foreground)",
		boxShadow: "var(--shadow-lg)",
		fontFamily: "'Geist Variable', sans-serif",
		fontSize: "12px",
		lineHeight: "1.45",
		padding: "8px 12px",
	},
	".cm-completionSection": {
		backgroundColor: "var(--muted)",
		color: "var(--muted-foreground)",
		fontSize: "11px",
		fontWeight: "500",
		padding: "4px 8px",
	},
});

export const EditorPane = forwardRef<EditorPaneHandle, EditorPaneProps>(function EditorPane(
	{
		projectId = null,
		label,
		fileId,
		slideStarts,
		projectFileIds,
		files,
		themeNames,
		projectThemes,
		yText,
		awareness,
		undoManager,
		readOnly,
		onUploadImages,
		onOpenFile,
		onPreviewImage,
		initialPosition,
		onCursorLineChange,
	},
	ref,
) {
	const position = useRef(initialPosition);
	const mountRef = useRef<HTMLDivElement | null>(null);
	const viewRef = useRef<EditorView | null>(null);
	const projectFileIdsSetRef = useRef<ReadonlySet<string>>(new Set(projectFileIds));
	const slideStartsRef = useRef(slideStarts);
	const readOnlyRef = useRef(readOnly);
	const wrapEnabledRef = useRef(true);
	const onCursorLineChangeRef = useRef(onCursorLineChange);
	const readOnlyCompartmentRef = useRef(new Compartment());
	const wrapCompartmentRef = useRef(new Compartment());
	const themeCompartmentRef = useRef(new Compartment());
	const [stats, setStats] = useState<EditorStats>(emptyStats);
	const [wrapEnabled, setWrapEnabled] = useState(true);
	const [isFocused, setIsFocused] = useState(false);
	const [isFormatting, setIsFormatting] = useState(false);
	const handleFormatRef = useRef<() => void>(() => undefined);
	const uploadImagesRef = useRef(onUploadImages);
	const onOpenFileRef = useRef(onOpenFile);
	const onPreviewImageRef = useRef(onPreviewImage);
	const projectIdRef = useRef(projectId);
	const isFocusedRef = useRef(isFocused);
	const { resolvedTheme } = useTheme();
	const resolvedThemeRef = useRef(resolvedTheme);

	const fileKind = useMemo(() => {
		if (!label) {
			return "No file";
		}

		if (isCssFileId(label)) {
			return "CSS";
		}

		return "Markdown";
	}, [label]);
	const completionConfigRef = useRef<EditorCompletionConfig>({
		fileKind: "markdown",
		currentFileId: null,
		files: [],
		themeNames: [],
		projectThemes: [],
	});

	useEffect(() => {
		completionConfigRef.current = {
			fileKind: fileKind === "CSS" ? "css" : "markdown",
			currentFileId: fileId,
			files,
			themeNames,
			projectThemes,
			loadTailwindCatalog,
		};
	}, [fileKind, fileId, files, themeNames, projectThemes]);

	const handleFormat = useCallback(async () => {
		const view = viewRef.current;
		if (!view || readOnly || fileKind === "No file" || isFormatting) {
			return;
		}

		setIsFormatting(true);
		try {
			const { prettier, markdown: markdownPlugin, postcss } = await loadPrettierModules();
			const source = view.state.doc.toString();
			const formatted = await prettier.format(source, {
				parser: fileKind === "CSS" ? "css" : "markdown",
				plugins: [fileKind === "CSS" ? postcss : markdownPlugin],
			});

			// Bail if a collaborator's edit landed while we were awaiting the format.
			const currentView = viewRef.current;
			if (!currentView || currentView.state.doc.toString() !== source || formatted === source) {
				return;
			}

			currentView.dispatch({ changes: computeTextChanges(source, formatted) });
			currentView.focus();
		} catch (error) {
			toast.error(
				error instanceof Error
					? `Could not format document: ${error.message}`
					: "Could not format document",
			);
		} finally {
			setIsFormatting(false);
		}
	}, [readOnly, fileKind, isFormatting]);

	useEffect(() => {
		handleFormatRef.current = handleFormat;
	}, [handleFormat]);

	useEffect(() => {
		uploadImagesRef.current = onUploadImages;
	}, [onUploadImages]);

	useEffect(() => {
		onCursorLineChangeRef.current = onCursorLineChange;
	}, [onCursorLineChange]);

	useEffect(() => {
		readOnlyRef.current = readOnly;
		viewRef.current?.dispatch({
			effects: readOnlyCompartmentRef.current.reconfigure([
				EditorState.readOnly.of(readOnly),
				EditorView.editable.of(!readOnly),
			]),
		});
	}, [readOnly]);

	useEffect(() => {
		wrapEnabledRef.current = wrapEnabled;
		viewRef.current?.dispatch({
			effects: wrapCompartmentRef.current.reconfigure(wrapEnabled ? EditorView.lineWrapping : []),
		});
	}, [wrapEnabled]);

	useEffect(() => {
		resolvedThemeRef.current = resolvedTheme;
		viewRef.current?.dispatch({
			effects: themeCompartmentRef.current.reconfigure(
				resolvedTheme === "dark" ? vsCodeDark : vsCodeLight,
			),
		});
	}, [resolvedTheme]);

	useEffect(() => {
		slideStartsRef.current = slideStarts;
		const view = viewRef.current;
		const next = slideStarts ?? [];
		if (!view || slideDividersMatch(view.state, next)) {
			return;
		}
		view.dispatch({ effects: setSlideStarts.of(next) });
	}, [slideStarts]);

	useEffect(() => {
		onOpenFileRef.current = onOpenFile;
		onPreviewImageRef.current = onPreviewImage;
		projectIdRef.current = projectId;
	}, [onOpenFile, onPreviewImage, projectId]);

	useEffect(() => {
		projectFileIdsSetRef.current = new Set(projectFileIds);
		const view = viewRef.current;
		if (view) {
			forceLinting(view);
		}
	}, [projectFileIds, themeNames, projectThemes]);

	useEffect(() => {
		isFocusedRef.current = isFocused;
		const view = viewRef.current;
		if (view && fileKind === "Markdown") {
			view.dispatch({ effects: setFocusDimming.of(isFocused) });
		}
	}, [isFocused, fileKind]);

	useEffect(() => {
		if (!mountRef.current || !fileId || !yText || !awareness || !undoManager) {
			setStats(emptyStats);
			return;
		}

		const documentKind = fileKind === "CSS" ? "css" : "markdown";
		const completionSource = createEditorCompletionSource(() => completionConfigRef.current);
		const languageExtension = documentKind === "css" ? css() : marpMarkdown();
		const assetReferenceLinter = linter((view) => {
			const docText = view.state.doc.toString();
			const projectFilesSet = projectFileIdsSetRef.current;
			const tree =
				documentKind === "markdown" && syntaxTree(view.state).length >= view.state.doc.length
					? syntaxTree(view.state)
					: undefined;
			const diagnostics: Diagnostic[] = findMissingAssetReferences(
				docText,
				fileId,
				documentKind,
				projectFilesSet,
				tree,
			).map((reference) => ({
				from: reference.from,
				to: reference.to,
				severity: "warning",
				source: "Project files",
				message: `File not found in project: ${reference.resolvedPath}`,
			}));

			if (documentKind === "markdown") {
				diagnostics.push(
					...toCodeMirrorDiagnostics(
						findMarpDiagnostics(
							docText,
							{
								documentId: fileId,
								projectFileIds: projectFilesSet,
								themeNames: completionConfigRef.current.themeNames,
								projectThemes: completionConfigRef.current.projectThemes,
							},
							view.state.doc,
						),
					),
				);
			}

			return diagnostics;
		});
		const editorEnhancements = createEditorEnhancements(documentKind, () => ({
			projectId: projectIdRef.current,
			documentId: fileId,
			fileKind: documentKind,
			projectFileIds: projectFileIdsSetRef.current,
			projectThemes: completionConfigRef.current.projectThemes,
			onOpenFile: (targetFileId) => onOpenFileRef.current?.(targetFileId),
			onPreviewImage: (targetFileId) => onPreviewImageRef.current?.(targetFileId),
		}));
		const uploadAndInsertImages = async (
			view: EditorView,
			imageFiles: File[],
			targetPosition: number,
			action: "dropped" | "pasted",
		) => {
			const lineStart = view.state.doc.lineAt(targetPosition).from;
			// Edits made during the upload can move the line.
			const insertPosition = Y.createRelativePositionFromTypeIndex(yText, lineStart);
			try {
				const { images, failures } = await uploadImagesRef.current!(imageFiles);
				if (failures.length > 0) {
					toast.error("Some images could not be uploaded", {
						description: failures.join("\n"),
					});
				}

				const currentView = viewRef.current;
				if (currentView !== view || images.length === 0) {
					return;
				}

				const { doc } = currentView.state;
				const index =
					yText.doc &&
					Y.createAbsolutePositionFromRelativePosition(insertPosition, yText.doc)?.index;
				const targetLine = doc.lineAt(Math.min(index ?? lineStart, doc.length));
				const markdown = `${images.map((image) => `![${image.alt}](${image.path})`).join("\n")}\n`;
				const cursor = targetLine.from + markdown.length;
				currentView.dispatch({
					changes: { from: targetLine.from, insert: markdown },
					selection: { anchor: cursor },
					effects: EditorView.scrollIntoView(cursor, { y: "center" }),
				});
				currentView.focus();
			} catch (error) {
				toast.error(error instanceof Error ? error.message : `Could not upload ${action} images`);
			}
		};
		const imageInputExtension = EditorView.domEventHandlers({
			dragover(event) {
				const dataTransfer = event.dataTransfer;
				if (
					readOnlyRef.current ||
					fileKind !== "Markdown" ||
					!uploadImagesRef.current ||
					!dataTransfer
				) {
					return false;
				}

				const items = Array.from(dataTransfer.items);
				const hasImage = items.some(
					(item) => item.kind === "file" && item.type.startsWith("image/"),
				);
				if (!hasImage) {
					return false;
				}

				event.preventDefault();
				dataTransfer.dropEffect = "copy";
				return true;
			},
			drop(event, view) {
				if (readOnlyRef.current || fileKind !== "Markdown" || !uploadImagesRef.current) {
					return false;
				}

				const droppedFiles = Array.from(event.dataTransfer?.files ?? []);
				const imageFiles = droppedFiles.filter((file) => file.type.startsWith("image/"));
				if (imageFiles.length === 0) {
					return false;
				}

				event.preventDefault();
				const droppedPosition =
					view.posAtCoords({ x: event.clientX, y: event.clientY }) ??
					view.state.selection.main.head;

				if (imageFiles.length !== droppedFiles.length) {
					toast.warning("Only image files can be dropped into the Markdown editor.");
				}

				void uploadAndInsertImages(view, imageFiles, droppedPosition, "dropped");

				return true;
			},
			paste(event, view) {
				if (readOnlyRef.current || fileKind !== "Markdown" || !uploadImagesRef.current) {
					return false;
				}

				const pastedFiles = Array.from(event.clipboardData?.files ?? []);
				const imageFiles = pastedFiles.filter((file) => file.type.startsWith("image/"));
				if (imageFiles.length === 0) {
					return false;
				}

				event.preventDefault();

				if (imageFiles.length !== pastedFiles.length) {
					toast.warning("Only image files can be pasted into the Markdown editor.");
				}

				void uploadAndInsertImages(view, imageFiles, view.state.selection.main.head, "pasted");

				return true;
			},
		});

		let lastReportedCursorLine = 0;

		const state = EditorState.create({
			// oxlint-disable-next-line no-base-to-string
			doc: yText.toString(),
			extensions: [
				basicSetup,
				slideDividers,
				EditorState.tabSize.of(2),
				languageExtension,
				assetReferenceLinter,
				lintGutter(),
				EditorState.languageData.of(() => [{ autocomplete: completionSource }]),
				Prec.highest(
					keymap.of([
						{
							key: "Mod-s",
							run: () => {
								toast("Marp Collab automatically saves your changes", {
									position: "bottom-center",
								});
								return true;
							},
						},
					]),
				),
				keymap.of([
					indentWithTab,
					{
						key: "Shift-Alt-f",
						run: () => {
							handleFormatRef.current();
							return true;
						},
					},
					// Unlike CodeMirror's own commands, these change the document even when it is read-only.
					...yUndoManagerKeymap.map((binding) => ({
						...binding,
						run: (view: EditorView) => !view.state.readOnly && (binding.run?.(view) ?? false),
					})),
				]),
				readOnlyCompartmentRef.current.of([
					EditorState.readOnly.of(readOnlyRef.current),
					EditorView.editable.of(!readOnlyRef.current),
				]),
				imageInputExtension,
				...editorEnhancements,
				yCollab(yText, awareness, { undoManager }),
				EditorView.updateListener.of((update) => {
					if (!update.docChanged && !update.selectionSet) {
						return;
					}
					if (update.docChanged) {
						const nextStats = getEditorStats(update.view, documentKind === "markdown");
						setStats(nextStats);
						if (nextStats.cursorLine !== lastReportedCursorLine) {
							lastReportedCursorLine = nextStats.cursorLine;
							onCursorLineChangeRef.current?.(nextStats.cursorLine);
						}
						return;
					}
					const { cursorLine, cursorColumn } = getCursorPosition(update.view);
					setStats((current) =>
						current.cursorLine === cursorLine && current.cursorColumn === cursorColumn
							? current
							: { ...current, cursorLine, cursorColumn },
					);
					if (cursorLine !== lastReportedCursorLine) {
						lastReportedCursorLine = cursorLine;
						onCursorLineChangeRef.current?.(cursorLine);
					}
				}),
				wrapCompartmentRef.current.of(wrapEnabledRef.current ? EditorView.lineWrapping : []),
				themeCompartmentRef.current.of(
					resolvedThemeRef.current === "dark" ? vsCodeDark : vsCodeLight,
				),
				Prec.highest(editorTheme),
			],
		});

		const view = new EditorView({
			state,
			parent: mountRef.current,
		});
		if (slideStartsRef.current) {
			view.dispatch({ effects: setSlideStarts.of(slideStartsRef.current) });
		}
		viewRef.current = view;
		if (documentKind === "markdown" && isFocusedRef.current) {
			view.dispatch({ effects: setFocusDimming.of(true) });
		}
		if (position.current?.file === fileId) {
			const line = Math.min(position.current.line, state.doc.lines);
			const anchor = state.doc.line(line).from;
			view.dispatch({ selection: { anchor }, scrollIntoView: true });
		}
		const initialStats = getEditorStats(view, documentKind === "markdown");
		lastReportedCursorLine = initialStats.cursorLine;
		setStats(initialStats);
		onCursorLineChangeRef.current?.(initialStats.cursorLine);

		return () => {
			if (viewRef.current === view) {
				position.current = {
					file: fileId,
					line: view.state.doc.lineAt(view.state.selection.main.head).number,
				};
				viewRef.current = null;
			}
			view.destroy();
		};
	}, [yText, awareness, undoManager, label, fileId, fileKind]);

	useImperativeHandle(ref, () => ({
		jumpToLine(line: number, focus = true) {
			const view = viewRef.current;
			if (!view) {
				return;
			}

			const targetLine = Math.min(Math.max(1, line), view.state.doc.lines);
			const docLine = view.state.doc.line(targetLine);
			view.dispatch({
				selection: { anchor: docLine.from },
				effects: EditorView.scrollIntoView(docLine.from, { y: "start" }),
			});
			if (focus) {
				view.focus();
			}
		},
		jumpToOffset(offset: number) {
			const view = viewRef.current;
			if (!view) {
				return;
			}

			const position = Math.min(Math.max(0, offset), view.state.doc.length);
			view.dispatch({
				selection: { anchor: position },
				effects: EditorView.scrollIntoView(position, { y: "center" }),
			});
			view.focus();
		},
	}));

	useHotkey(
		"Escape",
		() => {
			setIsFocused(false);
		},
		{ enabled: isFocused, conflictBehavior: "allow" },
	);

	return (
		<Card
			className={
				isFocused
					? "fixed inset-4 z-50 flex min-h-0 flex-col gap-0 overflow-hidden rounded-lg bg-card py-0 shadow-lg ring-1 ring-border"
					: "flex h-full min-h-0 flex-col gap-0 overflow-hidden rounded-none py-0 ring-0"
			}
		>
			<CardContent className="relative min-h-0 flex-1 p-0">
				{yText ? (
					<div ref={mountRef} className="h-full" />
				) : (
					<div className="flex h-full flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
						<div className="flex size-12 items-center justify-center rounded-md border border-dashed border-border bg-muted/40">
							<FileText className="size-6" />
						</div>
						<span>Choose a file on the left to get started</span>
					</div>
				)}
			</CardContent>

			<Separator />
			<CardFooter className="h-8 shrink-0 gap-3 bg-background px-3 py-0">
				<div
					className={cn(
						"min-w-0 flex-wrap items-center gap-3 font-mono text-xs text-muted-foreground tabular-nums",
						isFocused ? "flex" : "hidden 2xl:flex",
					)}
				>
					<span>{stats.words.toLocaleString()} words</span>
					<span>{stats.chars.toLocaleString()} chars</span>
					{fileKind === "Markdown" ? <span>{stats.slides.toLocaleString()} slides</span> : null}
				</div>
				<div className="ml-auto flex shrink-0 items-center gap-1">
					{readOnly ? <Badge variant="outline">Read-only</Badge> : null}
					<span className="mr-2 font-mono text-xs text-muted-foreground tabular-nums">
						Ln {stats.cursorLine}, Col {stats.cursorColumn}
					</span>
					<Tooltip>
						<TooltipTrigger
							render={
								<Button
									type="button"
									variant="ghost"
									size="icon-xs"
									aria-label="Format document"
									disabled={!yText || !label || readOnly || fileKind === "No file" || isFormatting}
									onClick={() => void handleFormat()}
								>
									{isFormatting ? <Loader2Icon className="animate-spin" /> : <WandSparkles />}
								</Button>
							}
						/>
						<TooltipContent>
							<span>Format document (Shift-Alt-F)</span>
						</TooltipContent>
					</Tooltip>
					<Tooltip>
						<TooltipTrigger
							render={
								<Button
									type="button"
									variant={wrapEnabled ? "secondary" : "ghost"}
									size="icon-xs"
									aria-pressed={wrapEnabled}
									aria-label={wrapEnabled ? "Disable line wrapping" : "Enable line wrapping"}
									onClick={() => setWrapEnabled((current) => !current)}
								>
									<WrapText />
								</Button>
							}
						/>
						<TooltipContent>
							<span>{wrapEnabled ? "Disable line wrapping" : "Enable line wrapping"}</span>
						</TooltipContent>
					</Tooltip>
					<Tooltip>
						<TooltipTrigger
							render={
								<Button
									type="button"
									variant={isFocused ? "secondary" : "ghost"}
									size="icon-xs"
									aria-pressed={isFocused}
									aria-label={isFocused ? "Exit focus mode" : "Enter focus mode"}
									onClick={() => setIsFocused((current) => !current)}
								>
									<Maximize2 />
								</Button>
							}
						/>
						<TooltipContent>
							<span>{isFocused ? "Exit focus mode" : "Enter focus mode"}</span>
						</TooltipContent>
					</Tooltip>
				</div>
			</CardFooter>
		</Card>
	);
});
