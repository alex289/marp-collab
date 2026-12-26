import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { colorSwatchesExtension } from "./color-swatches.ts";
import {
	commentDecorationsExtension,
	focusSlideDimmingExtension,
	setFocusDimming,
} from "./comment-decorations.ts";
import { markdownEditingExtensions } from "./editing-commands.ts";
import {
	editorHoverAndNavigationExtension,
	type EditorNavigationConfig,
} from "./navigation-and-hover.ts";
import { slideFoldingExtension } from "./slide-folding.ts";

export { setFocusDimming };

export const editorEnhancementsTheme = EditorView.theme({
	".cm-marp-speaker-note": {
		borderLeft: "2px solid color-mix(in oklab, var(--muted-foreground) 40%, transparent)",
		backgroundColor: "color-mix(in oklab, var(--muted) 45%, transparent)",
		fontStyle: "italic",
	},
	".cm-marp-comment-presenter": {
		borderLeft: "2px solid color-mix(in oklab, var(--primary) 65%, transparent)",
		backgroundColor: "color-mix(in oklab, var(--primary) 8%, transparent)",
	},
	".cm-marp-comment-demo": {
		borderLeft: "2px solid #f59e0b",
		backgroundColor: "color-mix(in oklab, #f59e0b 10%, transparent)",
	},
	".cm-marp-comment-include": {
		borderLeft: "2px solid #0ea5e9",
		backgroundColor: "color-mix(in oklab, #0ea5e9 9%, transparent)",
	},
	".cm-marp-comment-section": {
		borderLeft: "2px solid #8b5cf6",
		backgroundColor: "color-mix(in oklab, #8b5cf6 9%, transparent)",
	},
	".cm-marp-comment-directive": {
		backgroundColor: "color-mix(in oklab, var(--muted) 35%, transparent)",
	},
	".cm-slide-dimmed": {
		opacity: "0.42",
		transition: "opacity 150ms ease",
	},
	".cm-slide-dimmed:hover": {
		opacity: "0.85",
	},
	".cm-color-swatch": {
		position: "relative",
		display: "inline-block",
		width: "11px",
		height: "11px",
		marginRight: "5px",
		verticalAlign: "-1px",
		borderRadius: "3px",
		border: "1px solid color-mix(in oklab, var(--foreground) 28%, transparent)",
		boxShadow: "inset 0 0 0 1px color-mix(in oklab, var(--background) 35%, transparent)",
		cursor: "pointer",
		overflow: "hidden",
	},
	".cm-color-swatch-input": {
		position: "absolute",
		inset: "0",
		width: "100%",
		height: "100%",
		opacity: "0",
		padding: "0",
		border: "0",
		cursor: "pointer",
	},
	".cm-content.cm-mod-link-hover": {
		cursor: "pointer",
	},
	".cm-tooltip.cm-tooltip-hover": {
		border: "1px solid var(--border)",
		borderRadius: "var(--radius-md)",
		backgroundColor: "var(--popover)",
		color: "var(--popover-foreground)",
		boxShadow: "var(--shadow-lg)",
		fontFamily: "'Geist Variable', sans-serif",
		overflow: "hidden",
	},
	".cm-marp-hover": {
		maxWidth: "320px",
		padding: "8px 10px",
		fontSize: "12px",
		lineHeight: "1.45",
	},
	".cm-marp-hover-header": {
		display: "flex",
		alignItems: "baseline",
		justifyContent: "space-between",
		gap: "12px",
		marginBottom: "4px",
	},
	".cm-marp-hover-title": {
		fontFamily: "'Geist Mono Variable', monospace",
		fontWeight: "600",
		fontSize: "12px",
		color: "var(--popover-foreground)",
		overflow: "hidden",
		textOverflow: "ellipsis",
		whiteSpace: "nowrap",
	},
	".cm-marp-hover-subtitle": {
		fontSize: "11px",
		color: "var(--muted-foreground)",
		flexShrink: "0",
	},
	".cm-marp-hover-body": {
		display: "flex",
		flexDirection: "column",
		gap: "6px",
	},
	".cm-marp-hover-text": {
		margin: "0",
		color: "var(--muted-foreground)",
	},
	".cm-marp-hover-image": {
		display: "block",
		maxWidth: "280px",
		maxHeight: "160px",
		borderRadius: "var(--radius-sm)",
		border: "1px solid var(--border)",
		backgroundColor: "var(--muted)",
		objectFit: "contain",
	},
	".cm-marp-hover-snippet": {
		margin: "0",
		padding: "6px 8px",
		borderRadius: "var(--radius-sm)",
		backgroundColor: "var(--muted)",
		color: "var(--foreground)",
		fontFamily: "'Geist Mono Variable', monospace",
		fontSize: "11px",
		lineHeight: "1.4",
		whiteSpace: "pre-wrap",
		overflow: "hidden",
		maxHeight: "120px",
	},
	".cm-marp-hover-hint": {
		margin: "0",
		fontSize: "11px",
		color: "var(--muted-foreground)",
	},
});

export function createEditorEnhancements(
	kind: "markdown" | "css",
	getNavigationConfig: () => EditorNavigationConfig,
): Extension[] {
	const extensions: Extension[] = [
		colorSwatchesExtension(kind),
		...editorHoverAndNavigationExtension(getNavigationConfig),
		editorEnhancementsTheme,
	];

	if (kind === "markdown") {
		extensions.push(
			...markdownEditingExtensions(),
			slideFoldingExtension(),
			commentDecorationsExtension(),
			focusSlideDimmingExtension(),
		);
	}

	return extensions;
}
