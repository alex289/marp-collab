import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { Text } from "yjs";
import { isCssDeckFile } from "@/lib/file-types";
import { useAssetToken } from "@/lib/asset-token";
import {
	createMarpRenderer,
	getSlideTailwindCompiler,
	rewriteCssUrls,
	subscribeSlideTailwind,
	type SlideDisplay,
} from "@/lib/marp";
import { projectFileUrl } from "@/lib/project-file-url";
import { inlineProjectThemeFonts } from "@/lib/project-theme-fonts";
import { createProjectThemeStore } from "@/lib/project-theme-store";
import { upsertProjectTheme, type ProjectTheme } from "@/lib/project-themes";
import type { DeckFile } from "@/lib/types";

type ProjectRenderingOptions = {
	projectId: string;
	files: DeckFile[];
	stylesheetId: string | null;
	stylesheetText: Text | null;
	markdown: string;
	deckFileId: string | null;
};

const THEME_RETRY_DELAY_MS = 5_000;

function escapeHtml(text: string): string {
	return text.replace(
		/[&<>"']/g,
		(character) =>
			({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!,
	);
}

export function useProjectRendering({
	projectId,
	files,
	stylesheetId,
	stylesheetText,
	markdown,
	deckFileId,
}: ProjectRenderingOptions) {
	const { renderer, themes } = useMemo(() => {
		const renderer = createMarpRenderer(projectId);
		return {
			renderer,
			themes: createProjectThemeStore(renderer.setProjectThemes, renderer.listThemeNames()),
		};
	}, [projectId]);
	const themeSnapshot = useSyncExternalStore(themes.subscribe, themes.getSnapshot);
	const assetToken = useAssetToken(projectId);
	const cssFiles = useMemo(() => files.filter(isCssDeckFile), [files]);
	const hasFontFiles = useMemo(
		() => files.some((file) => file.type !== "folder" && /\.(woff2?|ttf|otf)$/i.test(file.id)),
		[files],
	);
	const hasAssetFiles = useMemo(
		() => files.some((file) => file.type !== "folder" && file.type !== "markdown"),
		[files],
	);

	const [assets, setAssets] = useState(() => ({
		projectId,
		files,
		version: 0,
		fontRequests: new Map<string, Promise<string | undefined>>(),
	}));
	// Project files have stable URLs. Re-uploaded files need a fresh cache key,
	// but keep cached fonts intact when no font files exist or only assetToken refreshes.
	if (assets.projectId !== projectId || assets.files !== files) {
		const projectChanged = assets.projectId !== projectId;
		setAssets({
			projectId,
			files,
			version: projectChanged || hasAssetFiles ? assets.version + 1 : assets.version,
			fontRequests: projectChanged || hasFontFiles ? new Map() : assets.fontRequests,
		});
	}

	const prepareStylesheet = useCallback(
		(css: string, fileId: string) =>
			inlineProjectThemeFonts(
				rewriteCssUrls(css, projectId, fileId, assetToken),
				projectId,
				assets.fontRequests,
			),
		[projectId, assetToken, assets.fontRequests],
	);

	const activeStylesheetId = useRef(stylesheetId);
	const themeLoadEpoch = useRef(0);
	useEffect(() => {
		activeStylesheetId.current = stylesheetId;
	}, [stylesheetId]);

	useEffect(() => {
		const controller = new AbortController();
		let retryTimer: ReturnType<typeof setTimeout> | undefined;
		themeLoadEpoch.current += 1;

		if (cssFiles.length === 0) {
			themes.update((current) => {
				if (current.length === 0) {
					return current;
				}
				const fromEditor = current.find((theme) => theme.id === activeStylesheetId.current);
				return fromEditor ? [fromEditor] : [];
			});
			return () => controller.abort();
		}

		async function loadThemes() {
			const loadedThemes = await Promise.all(
				cssFiles.map(async (file) => {
					try {
						const response = await fetch(projectFileUrl(projectId, file.id), {
							signal: controller.signal,
						});
						if (response.status >= 500) {
							return { id: file.id, css: null };
						}
						if (!response.ok) {
							return null;
						}
						return {
							id: file.id,
							css: await prepareStylesheet(await response.text(), file.id),
						};
					} catch {
						return { id: file.id, css: null };
					}
				}),
			);
			if (controller.signal.aborted) {
				return;
			}

			themes.update((current) => {
				// A theme that could not be fetched keeps its last CSS, so a deck on screen stays styled.
				const fromFiles = loadedThemes.flatMap((theme): ProjectTheme[] => {
					if (theme === null) {
						return [];
					}
					const { id, css } = theme;
					return css === null ? current.filter((known) => known.id === id) : [{ id, css }];
				});
				const fromEditor = current.find((theme) => theme.id === activeStylesheetId.current);
				const next = fromEditor ? upsertProjectTheme(fromFiles, fromEditor) : fromFiles;
				const unchanged =
					next.length === current.length &&
					next.every(
						({ id, css }, index) => id === current[index].id && css === current[index].css,
					);
				return unchanged ? current : next;
			});
			if (loadedThemes.some((theme) => theme?.css === null)) {
				retryTimer = setTimeout(() => void loadThemes(), THEME_RETRY_DELAY_MS);
			}
		}

		void loadThemes();
		return () => {
			controller.abort();
			clearTimeout(retryTimer);
		};
	}, [projectId, cssFiles, prepareStylesheet, themes]);

	useEffect(() => {
		// Unsynced text could replace a loaded theme with empty CSS.
		if (!stylesheetId || !stylesheetText) {
			return;
		}

		let generation = 0;
		async function applyTheme(fileId: string, text: Text) {
			const applied = ++generation;
			const epoch = themeLoadEpoch.current;
			// Embed fonts before registering the theme to avoid a flash of fallback fonts.
			// oxlint-disable-next-line no-base-to-string
			const embeddedCss = await prepareStylesheet(text.toString(), fileId);
			if (applied === generation && epoch === themeLoadEpoch.current) {
				themes.update((current) => upsertProjectTheme(current, { id: fileId, css: embeddedCss }));
			}
		}

		let timer: ReturnType<typeof setTimeout> | undefined;
		const scheduleTheme = () => {
			clearTimeout(timer);
			timer = setTimeout(() => {
				timer = undefined;
				void applyTheme(stylesheetId, stylesheetText);
			}, 150);
		};

		stylesheetText.observe(scheduleTheme);
		scheduleTheme();
		return () => {
			stylesheetText.unobserve(scheduleTheme);
			// Keep the last edit when switching away from the stylesheet.
			if (timer !== undefined) {
				clearTimeout(timer);
				void applyTheme(stylesheetId, stylesheetText);
			}
		};
	}, [stylesheetId, stylesheetText, prepareStylesheet, themes]);

	const compileTailwind = useSyncExternalStore(subscribeSlideTailwind, getSlideTailwindCompiler);
	const rendering = useMemo(() => {
		let slides: SlideDisplay;
		try {
			slides = renderer.render(markdown, deckFileId, assets.version, assetToken, compileTailwind);
		} catch (error) {
			const message = error instanceof Error ? error.message : "Unknown error";
			slides = {
				html: `<section><h1>Marp Render Error</h1><p>${escapeHtml(message)}</p></section>`,
				css: "",
				comments: [[]],
			};
		}
		return { projectThemes: themeSnapshot.themes, themeNames: themeSnapshot.names, slides };
	}, [renderer, markdown, deckFileId, assets.version, assetToken, themeSnapshot, compileTailwind]);

	return {
		...rendering,
		analyzeSlides: renderer.analyzeSlides,
	};
}
