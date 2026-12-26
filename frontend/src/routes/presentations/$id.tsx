import { readLibrary, rememberVisit } from "@/lib/library";
import { throw404OnError, cn } from "@/lib/utils";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod/v4-mini";
import * as Y from "yjs";
import { toast } from "sonner";
import {
	lazy,
	startTransition,
	Suspense,
	useCallback,
	useEffect,
	useEffectEvent,
	useMemo,
	useRef,
	useState,
} from "react";
import { QuickFindDialog } from "@/components/quick-find-dialog";
import { FileSidebar } from "@/components/file-sidebar";
import { ImagePreviewDialog } from "@/features/project-files/image-preview-dialog";
import { ProjectGitControls } from "@/components/project-git-setting";
import {
	GIT_SYNC_TOAST_ID,
	stepGitSyncNotification,
	type GitSyncNotificationState,
} from "@/lib/git-sync-notification";
import {
	useCollabDocument,
	usePresenceUser,
	useProjectPresence,
} from "@/hooks/use-collab-document";
import { hasMarkdownIncludes } from "@/lib/markdown-include";
import { useIncludedMarkdown } from "@/hooks/use-included-markdown";
import type { DeckFile, ProjectCollaboratorsResponse } from "@/lib/types";
import Navbar from "@/components/navbar";
import { PresenceAvatars } from "@/components/presence-avatars";
import { PresentationActions } from "@/components/presentation-actions";
import { ManageProjectCollaborator } from "@/components/dialog/manage-project-collaborator";
import { getProject } from "@/lib/project";
import { useHotkeys } from "@tanstack/react-hotkeys";
import { PresentationFrame } from "@/components/presentation-frame";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Separator } from "@/components/ui/separator";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { PresentationTimer } from "@/components/presentation-timer";
import { HelpDialog } from "@/components/dialog/help-dialog";
import type { EditorPaneHandle, MarkdownImageUploadResult } from "@/components/editor-pane";
import { SearchPanel } from "@/components/search-panel";
import { useProjectSearch } from "@/hooks/use-project-search";
import type { TextSearchMatch } from "@/lib/text-search";
import { OutlinePanel } from "@/components/outline-panel";
import { SlideOverviewPanel } from "@/components/slide-overview-panel";
import { parseMarkdownOutline } from "@/lib/outline";
import { countMarpSlides } from "@/lib/slide-count";
import {
	getEditableSlideDeck,
	getSlideNavigationLines,
	type DeckBlocks,
	type SlideEdit,
} from "@/lib/slide-blocks";
import { isCssDeckFile, isEditableDeckFile, isMarkdownDeckFile } from "@/lib/file-types";
import { PaneResizeHandle } from "@/components/pane-resize-handle";
import type { SlideChecks } from "@/lib/marp";
import { useProjectRendering } from "@/hooks/use-project-rendering";
import { fetcher } from "@/lib/fetcher";
import { applyThemeToYText, getMarkdownTheme } from "@/lib/markdown-theme";
import { API_URL } from "@/lib/config";
import { releaseWakeLock, requestWakeLock } from "@/lib/wake-lock";
import { useLiveDemo } from "@/hooks/use-live-demo";
import {
	stopDemoFromAudience,
	TOGGLE_AUDIENCE_FULLSCREEN,
	toggleAudienceFullscreen,
} from "@/lib/demo-share";
import { DemoAudienceVideo } from "@/components/demo-audience-video";
import {
	buildAwarenessPresentationState,
	createLocalPresentationUpdate,
	createPresentationSyncClock,
	createSyncSnapshotChannelMessage,
	DEFAULT_LASER_STATE,
	DEFAULT_ZOOM_STATE,
	isSameLaserState,
	isSameZoomState,
	mergeIncomingAwarenessStates,
	mergeIncomingChannelMessage,
	mergeIncomingChannelRelease,
	parsePresentationChannelMessage,
	parsePresentationSyncState,
	presentationSyncChannelName,
	type PresentationChannelMessage,
	type PresentationLaserState,
	type PresentationMergeResult,
	type PresentationSyncClock,
	type PresentationSyncSnapshot,
	type PresentationSyncState,
	type PresentationZoomState,
} from "@/lib/presentation-sync";
import { useProjectFilesWorkspace } from "@/features/project-files/use-project-files-workspace";
import { getImageUploadDestination } from "@/features/project-files/image-upload-paths";
import { getRelativeProjectFilePath } from "@/lib/project-file-path";
import {
	ChevronLeftIcon,
	ChevronRightIcon,
	LaptopIcon,
	MaximizeIcon,
	MonitorOffIcon,
	MonitorPlayIcon,
	PauseIcon,
	XIcon,
} from "lucide-react";
import useSWR from "swr";
import { FILES_CHANGED, GIT_SYNC_FINISHED } from "../../../../shared/collaboration.ts";
import { DEFAULT_DECK_FILE } from "../../../../shared/project-templates.ts";

const EditorPane = lazy(async () => {
	const m = await import("@/components/editor-pane");
	return { default: m.EditorPane };
});
const PreviewPane = lazy(async () => {
	const m = await import("@/components/preview-pane");
	return { default: m.PreviewPane };
});

const paramsValidator = z.object({
	id: z.uuid(),
});

const searchValidator = z.object({
	mode: z.optional(z.enum(["present", "viewer"])),
	file: z.optional(z.string()),
	fullscreen: z.optional(z.boolean()),
});

type PresentationSearch = {
	mode?: "present" | "viewer";
	file?: string;
	fullscreen?: boolean;
	slide?: number;
};

async function exitFullscreenQuietly() {
	try {
		await document.exitFullscreen();
	} catch {
		// Fullscreen already ended in the meantime, e.g. via Esc.
	}
}

function normalizeSearchSlide(slide: unknown) {
	if (slide === undefined || slide === null || slide === "") {
		return null;
	}

	const index =
		typeof slide === "number"
			? slide
			: typeof slide === "string"
				? Number.parseInt(slide, 10)
				: Number.NaN;
	return Number.isFinite(index) ? Math.max(0, index) : null;
}

export const Route = createFileRoute("/presentations/$id")({
	params: {
		parse: throw404OnError((data) => paramsValidator.parse(data)),
	},
	validateSearch: (search): PresentationSearch => {
		const slide = normalizeSearchSlide((search as { slide?: unknown }).slide);

		return {
			...searchValidator.parse(search),
			...(slide === null ? {} : { slide }),
		};
	},
	loader: ({ params }) => getProject(params.id),
	head: ({ loaderData }) => ({
		meta: loaderData ? [{ title: `${loaderData.project.name} - Marp Collab` }] : undefined,
	}),
	component: RouteComponent,
});

const SIDEBAR_DEFAULT_WIDTH = 304;
const SIDEBAR_COLLAPSED_WIDTH = 48;
const SIDEBAR_MIN_WIDTH = 220;
const SIDEBAR_MAX_WIDTH = 560;
const PREVIEW_MIN_WIDTH = 320;
const EDITOR_MIN_WIDTH = 320;

const SIDEBAR_WIDTH_STORAGE_KEY = "marp-collab:sidebar-width";
const PREVIEW_WIDTH_STORAGE_KEY = "marp-collab:preview-width";

function readStoredPaneWidth(key: string) {
	const raw = localStorage.getItem(key);
	const value = raw === null ? Number.NaN : Number.parseInt(raw, 10);
	return Number.isFinite(value) ? value : null;
}

function clampPaneWidth(value: number, min: number, max: number) {
	return Math.min(Math.max(value, min), Math.max(min, max));
}

function resolveSelectedFile(
	files: DeckFile[],
	isLoading: boolean,
	requestedFileId: string | undefined,
	selectedFile: DeckFile | null,
): DeckFile | null {
	if (files.length === 0) {
		return null;
	}

	if (selectedFile && (isLoading || files.some((file) => file.id === selectedFile.id))) {
		return selectedFile;
	}

	const requestedFile = requestedFileId
		? files.find((file) => file.id === requestedFileId && isMarkdownDeckFile(file))
		: null;

	return (
		requestedFile ??
		files.find((file) => file.id === DEFAULT_DECK_FILE) ??
		files.find((file) => isMarkdownDeckFile(file)) ??
		files[0] ??
		null
	);
}

function resolvePreviewFile(
	files: DeckFile[],
	selectedFile: DeckFile | null,
	previewFile: DeckFile | null,
): DeckFile | null {
	if (isMarkdownDeckFile(selectedFile)) {
		return selectedFile;
	}

	if (previewFile && files.some((file) => file.id === previewFile.id && isMarkdownDeckFile(file))) {
		return previewFile;
	}

	return files.find((file) => isMarkdownDeckFile(file)) ?? null;
}

function RouteComponent() {
	const { id } = Route.useParams();
	return <PresentationWorkspace key={id} id={id} />;
}

function PresentationWorkspace({ id }: { id: string }) {
	const { session } = Route.useRouteContext();
	const search = Route.useSearch();
	const navigate = Route.useNavigate();
	const presenceUser = usePresenceUser(session?.user ?? null);
	const { project, readOnly, folderId } = Route.useLoaderData();
	const [quickFindOpen, setQuickFindOpen] = useState(false);
	const [selectedFile, setSelectedFile] = useState<DeckFile | null>(null);
	const [previewImageFile, setPreviewImageFile] = useState<DeckFile | null>(null);
	const [filesChangedRevision, setFilesChangedRevision] = useState(0);
	const [collabRevision, setCollabRevision] = useState(0);

	const projectPresenceAwareness = useProjectPresence(
		id,
		session?.user ?? null,
		presenceUser,
		selectedFile?.id ?? null,
		(payload) => {
			if (payload === FILES_CHANGED) {
				setFilesChangedRevision((revision) => revision + 1);
			}
			if (payload === GIT_SYNC_FINISHED) {
				setCollabRevision((revision) => revision + 1);
			}
		},
	);
	const projectFiles = useProjectFilesWorkspace({
		projectId: id,
		selectedFile,
		onSelectFile: setSelectedFile,
		presenceAwareness: projectPresenceAwareness,
		currentUserId: presenceUser.userId,
	});
	const { files, isLoading, presenceByFileId, reload, uploadFiles } = projectFiles;
	useEffect(() => {
		if (filesChangedRevision > 0) {
			void reload();
		}
	}, [filesChangedRevision, reload]);
	const projectFileIds = useMemo(
		() => files.filter((file) => file.type !== "folder").map((file) => file.id),
		[files],
	);
	const { data: collaboratorsData } = useSWR<ProjectCollaboratorsResponse>(
		`${API_URL}/projects/${id}/collaborators`,
		fetcher,
	);
	const projectOwner = collaboratorsData?.owner;
	const storedCollaborators = collaboratorsData?.collaborators;
	const presenterUsers = useMemo(() => {
		const otherUsers = selectedFile ? (presenceByFileId.get(selectedFile.id) ?? []) : [];

		return [
			{ name: presenceUser.userName, image: presenceUser.image },
			...otherUsers.map((user) => ({ name: user.name, image: user.image })),
			...(projectOwner ? [{ name: projectOwner.userName, image: projectOwner.userImage }] : []),
			...(storedCollaborators ?? []).map((user) => ({
				name: user.userName,
				image: user.userImage,
			})),
		];
	}, [
		presenceByFileId,
		presenceUser.image,
		presenceUser.userName,
		projectOwner,
		selectedFile,
		storedCollaborators,
	]);
	const collabDocumentName =
		selectedFile?.type === "markdown" ? (selectedFile.documentName ?? null) : null;
	const hasCollabDocument = Boolean(collabDocumentName);
	const collab = useCollabDocument(
		collabDocumentName,
		session?.user ?? null,
		presenceUser,
		collabRevision,
	);
	const [localGitSyncActive, setLocalGitSyncActive] = useState(false);
	const gitSyncNotificationRef = useRef<GitSyncNotificationState>("idle");
	useEffect(() => {
		const next = stepGitSyncNotification(gitSyncNotificationRef.current, {
			localSyncActive: localGitSyncActive,
			status: collab.status,
			hasDocument: hasCollabDocument,
		});
		gitSyncNotificationRef.current = next.state;
		if (next.toast === "syncing") {
			toast.info("This project is syncing with Git. Reconnecting once it's done…", {
				id: GIT_SYNC_TOAST_ID,
			});
		} else if (next.toast === "reconnected") {
			toast.success("Git sync finished. You're reconnected.", {
				id: GIT_SYNC_TOAST_ID,
			});
		} else if (next.toast === "dismiss") {
			toast.dismiss(GIT_SYNC_TOAST_ID);
		}
	}, [collab.status, hasCollabDocument, localGitSyncActive]);
	useEffect(
		() => () => {
			if (gitSyncNotificationRef.current === "remote-syncing") {
				toast.dismiss(GIT_SYNC_TOAST_ID);
			}
		},
		[],
	);
	const [previewFile, setPreviewFile] = useState<DeckFile | null>(null);
	const [sidebarOpen, setSidebarOpen] = useState(true);
	const [sidebarWidth, setSidebarWidth] = useState(
		() => readStoredPaneWidth(SIDEBAR_WIDTH_STORAGE_KEY) ?? SIDEBAR_DEFAULT_WIDTH,
	);
	const [previewWidth, setPreviewWidth] = useState<number | null>(() =>
		readStoredPaneWidth(PREVIEW_WIDTH_STORAGE_KEY),
	);
	const [sidebarResizing, setSidebarResizing] = useState(false);
	const mainRef = useRef<HTMLElement | null>(null);
	const [markdown, setMarkdown] = useState("");
	const [slideIndex, setSlideIndex] = useState(() => search.slide ?? 0);
	const [isBlanked, setIsBlanked] = useState(false);
	const [zoomState, setZoomState] = useState<PresentationZoomState>(DEFAULT_ZOOM_STATE);
	const [laserState, setLaserState] = useState<PresentationLaserState>(DEFAULT_LASER_STATE);
	const [cursorLine, setCursorLine] = useState(1);
	const [pendingCursorJump, setPendingCursorJump] = useState<{
		userId: string;
		userName: string;
	} | null>(null);
	const editorPaneRef = useRef<EditorPaneHandle | null>(null);
	const presentationContainerRef = useRef<HTMLDivElement | null>(null);
	const presentationClockRef = useRef<PresentationSyncClock>(createPresentationSyncClock());
	const presentationChannelRef = useRef<BroadcastChannel | null>(null);
	const lastLocalAwarenessStateRef = useRef<PresentationSyncState | null>(null);
	const presentationSnapshotRef = useRef<PresentationSyncSnapshot>({
		slideIndex: search.slide ?? 0,
		blanked: false,
		demo: false,
		zoomState: DEFAULT_ZOOM_STATE,
		laserState: DEFAULT_LASER_STATE,
	});

	useEffect(() => {
		const timer = window.setTimeout(() => {
			localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(sidebarWidth));
		}, 250);
		return () => window.clearTimeout(timer);
	}, [sidebarWidth]);

	useEffect(() => {
		const timer = window.setTimeout(() => {
			if (previewWidth === null) {
				localStorage.removeItem(PREVIEW_WIDTH_STORAGE_KEY);
			} else {
				localStorage.setItem(PREVIEW_WIDTH_STORAGE_KEY, String(previewWidth));
			}
		}, 250);
		return () => window.clearTimeout(timer);
	}, [previewWidth]);

	const resizeSidebar = useCallback((clientX: number) => {
		const rect = mainRef.current?.getBoundingClientRect();
		if (!rect) {
			return;
		}

		setSidebarWidth(
			clampPaneWidth(
				Math.round(clientX - rect.left),
				SIDEBAR_MIN_WIDTH,
				Math.min(SIDEBAR_MAX_WIDTH, rect.width * 0.4),
			),
		);
	}, []);

	const nudgeSidebar = useCallback((delta: number) => {
		setSidebarWidth((width) => clampPaneWidth(width + delta, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH));
	}, []);

	const resizePreview = useCallback(
		(clientX: number) => {
			const rect = mainRef.current?.getBoundingClientRect();
			if (!rect) {
				return;
			}

			const sidebarColumn = sidebarOpen ? sidebarWidth : SIDEBAR_COLLAPSED_WIDTH;
			setPreviewWidth(
				clampPaneWidth(
					Math.round(rect.right - clientX),
					PREVIEW_MIN_WIDTH,
					rect.width - sidebarColumn - EDITOR_MIN_WIDTH,
				),
			);
		},
		[sidebarOpen, sidebarWidth],
	);

	const resetPaneLayout = useCallback(() => {
		setSidebarWidth(SIDEBAR_DEFAULT_WIDTH);
		setPreviewWidth(null);
	}, []);

	const nudgePreview = useCallback((delta: number) => {
		const rect = mainRef.current?.getBoundingClientRect();
		setPreviewWidth((width) => {
			// Resolve the default grid width so the first keyboard nudge starts at the displayed width.
			const current = width ?? Math.max(PREVIEW_MIN_WIDTH, Math.round((rect?.width ?? 0) * 0.42));
			return clampPaneWidth(
				current - delta,
				PREVIEW_MIN_WIDTH,
				rect ? rect.width - SIDEBAR_MIN_WIDTH - EDITOR_MIN_WIDTH : current,
			);
		});
	}, []);

	const uploadDroppedImages = useCallback(
		async (imageFiles: File[]): Promise<MarkdownImageUploadResult> => {
			if (!selectedFile || !isMarkdownDeckFile(selectedFile)) {
				return { images: [], failures: ["Images can only be inserted into a Markdown file."] };
			}

			const destination = getImageUploadDestination(files, selectedFile.id);
			const { uploadedFiles, failures } = await uploadFiles(imageFiles, destination || undefined);
			const images = uploadedFiles.map((file) => {
				const relativePath = getRelativeProjectFilePath(selectedFile.id, file.id);
				const fileName = relativePath.split("/").at(-1) ?? relativePath;

				return {
					alt: fileName.replace(/\.[^.]+$/, ""),
					path: relativePath,
				};
			});

			return { images, failures };
		},
		[files, uploadFiles, selectedFile],
	);

	const isPresentation = search.mode === "present" || search.mode === "viewer";
	const userId = session?.user.id;
	const [resume] = useState(() =>
		!isPresentation && !search.file && userId
			? readLibrary(userId).visits.find((entry) => entry.id === id)
			: undefined,
	);
	const isViewer = search.mode === "viewer";
	const autoFullscreen = search.fullscreen === true;
	// Editing another file, such as the theme, must not move the preview.
	const isEditingPreviewFile =
		isMarkdownDeckFile(selectedFile) && selectedFile.id === previewFile?.id;

	// Render with includes expanded. The editor and its cursor keep the original source.
	const included = useIncludedMarkdown(markdown, id, previewFile?.id ?? null);
	const renderedMarkdown = included.markdown;
	const hasIncludes = useMemo(() => hasMarkdownIncludes(markdown), [markdown]);
	const expandedLine = useMemo(
		() => included.sourceLines.indexOf(cursorLine) + 1,
		[included.sourceLines, cursorLine],
	);

	// Adjust state during render instead of in effects to avoid an extra commit.
	const nextSelectedFile = resolveSelectedFile(
		files,
		isLoading,
		search.file ?? resume?.file,
		selectedFile,
	);
	if (nextSelectedFile !== selectedFile) {
		setSelectedFile(nextSelectedFile);
	}

	const nextPreviewFile = resolvePreviewFile(files, selectedFile, previewFile);
	if (nextPreviewFile !== previewFile) {
		setPreviewFile(nextPreviewFile);
	}

	if (!selectedFile && markdown !== "") {
		setMarkdown("");
	}

	const syncedYText =
		collab.yText && collab.synced && collab.documentName === (selectedFile?.documentName ?? null)
			? collab.yText
			: null;

	useEffect(() => {
		// Keep rendering the last deck while the new document syncs to preserve preview scroll.
		if (!isMarkdownDeckFile(selectedFile) || !syncedYText) {
			return;
		}

		const publish = () => {
			// oxlint-disable-next-line no-base-to-string
			const next = syncedYText.toString();
			startTransition(() => {
				setMarkdown(next);
			});
		};

		let debounceTimer: ReturnType<typeof setTimeout> | undefined;
		let maxWaitTimer: ReturnType<typeof setTimeout> | undefined;
		const flush = () => {
			clearTimeout(debounceTimer);
			clearTimeout(maxWaitTimer);
			debounceTimer = undefined;
			maxWaitTimer = undefined;
			publish();
		};
		const scheduleSync = () => {
			clearTimeout(debounceTimer);
			debounceTimer = setTimeout(flush, 50);
			if (maxWaitTimer === undefined) {
				maxWaitTimer = setTimeout(flush, 150);
			}
		};
		// Publish initial document contents immediately so the first preview renders without delay.
		const syncInitial = () => {
			// oxlint-disable-next-line no-base-to-string
			setMarkdown(syncedYText.toString());
		};
		syncInitial();
		syncedYText.observe(scheduleSync);

		return () => {
			clearTimeout(debounceTimer);
			clearTimeout(maxWaitTimer);
			syncedYText.unobserve(scheduleSync);
		};
	}, [syncedYText, selectedFile]);

	const stylesheetId = selectedFile && isCssDeckFile(selectedFile) ? selectedFile.id : null;
	const { projectThemes, themeNames, analyzeSlides, slides } = useProjectRendering({
		projectId: id,
		files,
		stylesheetId,
		stylesheetText: syncedYText,
		markdown: renderedMarkdown,
		deckFileId: previewFile?.id ?? null,
	});
	const slideLines = useMemo(
		() =>
			"slideSource" in slides ? getSlideNavigationLines(renderedMarkdown, slides.slideSource) : [],
		[renderedMarkdown, slides],
	);
	const estimatedSlideCount = useMemo(() => countMarpSlides(renderedMarkdown), [renderedMarkdown]);
	// Directives such as headingDivider create slides that only the rendered deck knows about.
	const slideCount = slideLines.length || estimatedSlideCount;
	const followSlideIndex = isEditingPreviewFile
		? Math.max(0, slideLines.filter((line) => line <= (expandedLine || cursorLine)).length - 1)
		: null;

	const pendingVisitRef = useRef<{
		userId: string;
		visit: Parameters<typeof rememberVisit>[1];
	} | null>(null);
	const visitTimerRef = useRef<number | undefined>(undefined);

	useEffect(() => {
		const flushPendingVisit = () => {
			window.clearTimeout(visitTimerRef.current);
			visitTimerRef.current = undefined;
			const pending = pendingVisitRef.current;
			if (!pending) {
				return;
			}
			pendingVisitRef.current = null;
			rememberVisit(pending.userId, pending.visit);
		};
		window.addEventListener("pagehide", flushPendingVisit);
		return () => {
			window.removeEventListener("pagehide", flushPendingVisit);
			flushPendingVisit();
		};
	}, []);

	useEffect(() => {
		if (
			!userId ||
			isPresentation ||
			!syncedYText ||
			!selectedFile ||
			followSlideIndex === null ||
			!included.sourceLinesInSync
		) {
			return;
		}
		pendingVisitRef.current = {
			userId,
			visit: {
				id,
				file: selectedFile.id,
				line: cursorLine,
				slide: followSlideIndex + 1,
				total: slideCount,
				opened: Date.now(),
			},
		};
		window.clearTimeout(visitTimerRef.current);
		visitTimerRef.current = window.setTimeout(() => {
			visitTimerRef.current = undefined;
			const pending = pendingVisitRef.current;
			if (!pending) {
				return;
			}
			pendingVisitRef.current = null;
			rememberVisit(pending.userId, pending.visit);
		}, 500);
	}, [
		userId,
		id,
		selectedFile,
		syncedYText,
		isPresentation,
		cursorLine,
		followSlideIndex,
		slideCount,
		included.sourceLinesInSync,
	]);

	const outlineSlideContext = useMemo(
		() =>
			isEditingPreviewFile &&
			"slideSource" in slides &&
			(!hasIncludes || included.sourceLinesInSync)
				? {
						startLines: slides.slideSource.startLines,
						comments: slides.comments,
						sourceLines: hasIncludes ? included.sourceLines : undefined,
					}
				: undefined,
		[hasIncludes, included.sourceLines, included.sourceLinesInSync, isEditingPreviewFile, slides],
	);
	const outlineItems = useMemo(
		() => parseMarkdownOutline(markdown, outlineSlideContext),
		[markdown, outlineSlideContext],
	);

	const navigationHeadings = useMemo(
		() => (hasIncludes ? parseMarkdownOutline(renderedMarkdown) : outlineItems),
		[hasIncludes, renderedMarkdown, outlineItems],
	);
	const sourceLines = useMemo(() => {
		if (!isEditingPreviewFile || !syncedYText || !included.sourceLinesInSync) {
			return [];
		}
		return hasIncludes
			? slideLines.map((line) => included.sourceLines[line - 1] ?? line)
			: slideLines;
	}, [
		slideLines,
		hasIncludes,
		isEditingPreviewFile,
		syncedYText,
		included.sourceLinesInSync,
		included.sourceLines,
	]);
	// Several expanded slides can share the same include line in the source.
	const [target, setTarget] = useState<{ index: number; file: string | null; line: number } | null>(
		null,
	);
	const targetApplies =
		target &&
		target.file === selectedFile?.id &&
		target.line === cursorLine &&
		sourceLines[target.index] === cursorLine;
	if (target && !targetApplies) {
		setTarget(null);
	}
	const activeSlide = targetApplies ? target.index : sourceLines.length ? followSlideIndex : null;
	function jumpToSlide(index: number) {
		const line = sourceLines[index];
		if (line !== undefined) {
			editorPaneRef.current?.jumpToLine(line);
			if (hasIncludes) {
				setTarget({ index, file: selectedFile?.id ?? null, line });
			}
		}
	}

	const currentTheme = useMemo(() => getMarkdownTheme(markdown) ?? "default", [markdown]);
	const themeText = isMarkdownDeckFile(selectedFile) && !collab.readOnly ? syncedYText : null;

	const handleThemeChange = useCallback(
		(theme: string) => {
			if (themeText) {
				applyThemeToYText(themeText, theme);
			}
		},
		[themeText],
	);

	const [pendingSearchJump, setPendingSearchJump] = useState<{
		fileId: string;
		offset: number;
	} | null>(null);

	const handleSelectSearchMatch = useCallback(
		(fileId: string, match: TextSearchMatch) => {
			if (fileId === selectedFile?.id) {
				editorPaneRef.current?.jumpToOffset(match.startOffset);
				return;
			}

			const targetFile = files.find((file) => file.id === fileId);
			if (targetFile && isEditableDeckFile(targetFile)) {
				setSelectedFile(targetFile);
				setPendingSearchJump({ fileId, offset: match.startOffset });
			}
		},
		[files, selectedFile?.id],
	);

	if (pendingSearchJump && selectedFile?.id && selectedFile.id !== pendingSearchJump.fileId) {
		setPendingSearchJump(null);
	}

	useEffect(() => {
		if (!pendingSearchJump || selectedFile?.id !== pendingSearchJump.fileId || !syncedYText) {
			return;
		}

		const offset = pendingSearchJump.offset;
		const frame = window.requestAnimationFrame(() => {
			editorPaneRef.current?.jumpToOffset(offset);
			setPendingSearchJump(null);
		});
		return () => window.cancelAnimationFrame(frame);
	}, [pendingSearchJump, selectedFile?.id, syncedYText]);

	const projectSearch = useProjectSearch({
		projectId: id,
		activeFileId: isEditableDeckFile(selectedFile) ? selectedFile.id : null,
		activeYText: syncedYText,
		readOnly: collab.readOnly,
		onSelectMatch: handleSelectSearchMatch,
	});

	const jumpToUserCursor = useCallback(
		(userId: string) => {
			const doc = collab.yText?.doc;
			if (!collab.awareness || !collab.yText || !doc) {
				return false;
			}

			for (const state of collab.awareness.getStates().values()) {
				const user = (state as { user?: { id?: string } }).user;
				if (user?.id !== userId) {
					continue;
				}

				const cursor = (state as { cursor?: { head?: unknown } }).cursor;
				if (!cursor?.head) {
					continue;
				}

				try {
					const head = Y.createAbsolutePositionFromRelativePosition(
						Y.createRelativePositionFromJSON(cursor.head),
						doc,
					);
					if (!head || head.type !== collab.yText) {
						continue;
					}

					editorPaneRef.current?.jumpToOffset(head.index);
					return true;
				} catch {
					continue;
				}
			}

			return false;
		},
		[collab.awareness, collab.yText],
	);

	const handleParticipantClick = useCallback(
		(participantId: string) => {
			if (!participantId || participantId === presenceUser.userId) {
				return;
			}

			let participantName = "This user";
			let targetFileId: string | null = null;
			for (const state of projectPresenceAwareness?.getStates().values() ?? []) {
				const user = (state as { user?: { id?: string; name?: string } }).user;
				if (user?.id !== participantId) {
					continue;
				}

				participantName = user.name ?? participantName;
				const activeFile = (state as { activeFile?: { fileId?: unknown } | null }).activeFile;
				if (typeof activeFile?.fileId === "string") {
					targetFileId = activeFile.fileId;
					break;
				}
			}

			if (targetFileId && targetFileId !== selectedFile?.id) {
				const targetFile = files.find((file) => file.id === targetFileId);
				if (targetFile && isEditableDeckFile(targetFile)) {
					setSelectedFile(targetFile);
					setPendingCursorJump({ userId: participantId, userName: participantName });
					return;
				}
			}

			if (!jumpToUserCursor(participantId)) {
				// The cursor may not have been broadcast yet; keep retrying briefly.
				setPendingCursorJump({ userId: participantId, userName: participantName });
			}
		},
		[files, jumpToUserCursor, presenceUser.userId, projectPresenceAwareness, selectedFile?.id],
	);

	useEffect(() => {
		if (!pendingCursorJump || !collab.awareness || !collab.synced) {
			return;
		}

		const awareness = collab.awareness;
		const retry = () => {
			if (jumpToUserCursor(pendingCursorJump.userId)) {
				setPendingCursorJump(null);
			}
		};
		retry();
		awareness.on("change", retry);
		const timeout = window.setTimeout(() => {
			setPendingCursorJump(null);
			toast(`${pendingCursorJump.userName} has no cursor in this file right now.`);
		}, 4000);

		return () => {
			awareness.off("change", retry);
			window.clearTimeout(timeout);
		};
	}, [collab.awareness, collab.synced, jumpToUserCursor, pendingCursorJump]);

	const canEditSlides =
		isEditingPreviewFile && syncedYText !== null && !collab.readOnly && !hasIncludes;
	const slideEditHint = hasIncludes
		? "Edit the source files to change slides in this deck with includes."
		: !isEditingPreviewFile
			? "Open this deck in the editor to change its slides."
			: collab.readOnly && syncedYText
				? "You have read-only access to this deck."
				: "Connect to the deck to change its slides.";

	function handleSlideEdit(
		source: string,
		fileId: string | null,
		edit: SlideEdit,
		before: SlideChecks,
	): DeckBlocks | null {
		const yText = syncedYText;
		if (!canEditSlides || !yText?.doc || fileId !== selectedFile?.id) {
			return null;
		}

		// Thumbnail indexes can be stale after a remote edit. Verify the source before applying them.
		// oxlint-disable-next-line no-base-to-string
		if (source !== yText.toString()) {
			toast("The deck changed. Try the slide action again.");
			return null;
		}
		if (source === edit.markdown) {
			return null;
		}

		let line: number;
		let next: DeckBlocks | null;
		try {
			const { slideSource, slideSettings, slideDirectives } = analyzeSlides(edit.markdown);
			if (slideSettings !== before.slideSettings) {
				toast.error("Move deck-wide directives to the front matter before making this slide edit.");
				return null;
			}
			// Check stationary slides for changes in directives inherited from the edited slide.
			if (
				edit.origins.some(
					(origin, index) =>
						origin !== null && slideDirectives[index] !== before.slideDirectives[origin],
				)
			) {
				toast.error(
					"This edit would restyle other slides through directives they inherit, like paginate or class. Edit the Markdown directly.",
				);
				return null;
			}
			next = getEditableSlideDeck(edit.markdown, slideSource);
			if (next?.blocks.length !== edit.slideCount) {
				toast.error("This edit would change the deck’s slide breaks. Edit the Markdown directly.");
				return null;
			}
			line = getSlideNavigationLines(edit.markdown, slideSource)[edit.index];
		} catch {
			toast.error("This edit could not be rendered. Edit the Markdown directly.");
			return null;
		}

		collab.undoManager?.stopCapturing();
		yText.doc.transact(() => {
			for (let i = edit.splices.length - 1; i >= 0; i -= 1) {
				const { index, deleteCount, insert } = edit.splices[i];
				if (deleteCount) {
					yText.delete(index, deleteCount);
				}
				if (insert) {
					yText.insert(index, insert);
				}
			}
		});
		collab.undoManager?.stopCapturing();

		setMarkdown(edit.markdown);
		editorPaneRef.current?.jumpToLine(line, false);
		return next;
	}

	const presentationFileId = selectedFile?.type === "markdown" ? selectedFile.id : null;
	const commitLocalPresentationChange = useCallback(
		(
			patch: Partial<PresentationSyncSnapshot>,
			changed: { view?: boolean; blanked?: boolean; demo?: boolean },
		) => {
			const previous = presentationSnapshotRef.current;
			const next: PresentationSyncSnapshot = { ...previous, ...patch };
			presentationSnapshotRef.current = next;

			if (patch.slideIndex !== undefined && patch.slideIndex !== previous.slideIndex) {
				setSlideIndex(patch.slideIndex);
			}
			if (patch.blanked !== undefined && patch.blanked !== previous.blanked) {
				setIsBlanked(patch.blanked);
			}
			if (patch.zoomState !== undefined && !isSameZoomState(patch.zoomState, previous.zoomState)) {
				setZoomState(patch.zoomState);
			}
			if (
				patch.laserState !== undefined &&
				!isSameLaserState(patch.laserState, previous.laserState)
			) {
				setLaserState(patch.laserState);
			}

			if (!isPresentation || !presentationFileId) {
				return;
			}

			const update = createLocalPresentationUpdate({
				fileId: presentationFileId,
				userId: presenceUser.userId,
				isViewer,
				snapshot: next,
				clock: presentationClockRef.current,
				changed,
			});
			presentationClockRef.current = update.clock;
			lastLocalAwarenessStateRef.current = update.awarenessState;
			presentationChannelRef.current?.postMessage(update.channelMessage);
			collab.awareness?.setLocalStateField("presentation", update.awarenessState);
		},
		[collab.awareness, isPresentation, isViewer, presenceUser.userId, presentationFileId],
	);

	const handleLocalDemoChange = useCallback(
		(active: boolean) => {
			commitLocalPresentationChange({ demo: active }, { demo: true });
		},
		[commitLocalPresentationChange],
	);

	const demoDeck = selectedFile?.type === "markdown" ? `${id}/${selectedFile.id}` : null;
	const {
		presenterDemoDeck,
		isDemo,
		setIsDemo,
		isSharingDemo,
		demoContainer,
		handleHasSpeakerNotesChange,
		startDemo,
		endLocalDemo,
	} = useLiveDemo(demoDeck, search.mode, handleLocalDemoChange);
	const [wasPresentation, setWasPresentation] = useState(isPresentation);
	if (wasPresentation !== isPresentation) {
		setWasPresentation(isPresentation);
		if (isPresentation) {
			setSlideIndex(search.slide ?? 0);
			setIsBlanked(false);
			setIsDemo(false);
			setZoomState(DEFAULT_ZOOM_STATE);
			setLaserState(DEFAULT_LASER_STATE);
		}
	}

	const toggleBlanked = useCallback(() => {
		commitLocalPresentationChange(
			{ blanked: !presentationSnapshotRef.current.blanked },
			{ blanked: true },
		);
	}, [commitLocalPresentationChange]);

	const handleLocalZoomChange = useCallback(
		(nextZoom: PresentationZoomState) => {
			if (isSameZoomState(nextZoom, presentationSnapshotRef.current.zoomState)) {
				return;
			}
			commitLocalPresentationChange({ zoomState: nextZoom }, { view: true });
		},
		[commitLocalPresentationChange],
	);

	const handleLocalLaserChange = useCallback(
		(nextLaser: PresentationLaserState) => {
			if (isSameLaserState(nextLaser, presentationSnapshotRef.current.laserState)) {
				return;
			}
			commitLocalPresentationChange({ laserState: nextLaser }, { view: true });
		},
		[commitLocalPresentationChange],
	);

	useEffect(() => {
		if (!isPresentation) {
			presentationClockRef.current = createPresentationSyncClock();
			lastLocalAwarenessStateRef.current = null;
			presentationSnapshotRef.current = {
				slideIndex: 0,
				blanked: false,
				demo: false,
				zoomState: DEFAULT_ZOOM_STATE,
				laserState: DEFAULT_LASER_STATE,
			};
			return;
		}
		return () => {
			presentationClockRef.current = createPresentationSyncClock();
			lastLocalAwarenessStateRef.current = null;
		};
	}, [isPresentation, isViewer, demoDeck]);

	useEffect(() => {
		if (!isPresentation) {
			return;
		}

		void requestWakeLock();

		return () => {
			void releaseWakeLock();
		};
	}, [isPresentation]);

	useEffect(() => {
		if (!isPresentation) {
			return;
		}

		const initialSlide = search.slide ?? null;
		if (initialSlide === null || presentationClockRef.current.viewUpdatedAt > 0) {
			return;
		}

		presentationSnapshotRef.current = {
			...presentationSnapshotRef.current,
			slideIndex: initialSlide,
		};
		setSlideIndex(initialSlide);
	}, [isPresentation, search.slide]);

	const maxSlideIndex = Math.max(0, slideCount - 1);
	// Clamp only when the deck shrinks, so a slide received from the presenter
	// survives while included files are still loading.
	const [clampedForSlideCount, setClampedForSlideCount] = useState(slideCount);
	if (clampedForSlideCount !== slideCount) {
		const shrank = slideCount < clampedForSlideCount;
		setClampedForSlideCount(slideCount);
		if (shrank && slideIndex > maxSlideIndex) {
			setSlideIndex(maxSlideIndex);
		}
	}
	useEffect(() => {
		if (presentationSnapshotRef.current.slideIndex > maxSlideIndex && slideCount > 0) {
			if (slideIndex <= maxSlideIndex) {
				presentationSnapshotRef.current = {
					...presentationSnapshotRef.current,
					slideIndex,
				};
			}
		}
	}, [maxSlideIndex, slideCount, slideIndex]);
	const displaySlideIndex = Math.min(slideIndex, maxSlideIndex);
	const [fullscreenPrompt, setFullscreenPrompt] = useState<"initial" | "requested" | null>(
		autoFullscreen ? "initial" : null,
	);

	const isDeckComplete = syncedYText !== null && (!hasIncludes || included.sourceLines.length > 0);
	const stepLocalSlide = useCallback(
		(delta: 1 | -1) => {
			const syncedIndex = presentationSnapshotRef.current.slideIndex;
			// The slide count is too low until the deck and its includes have loaded.
			if (syncedIndex > maxSlideIndex && !isDeckComplete) {
				return;
			}
			const currentIndex = Math.min(syncedIndex, maxSlideIndex);
			const nextSlide = Math.min(Math.max(currentIndex + delta, 0), maxSlideIndex);
			if (nextSlide === syncedIndex) {
				return;
			}
			commitLocalPresentationChange(
				{ slideIndex: nextSlide, zoomState: DEFAULT_ZOOM_STATE },
				{ view: true },
			);
		},
		[commitLocalPresentationChange, isDeckComplete, maxSlideIndex],
	);

	const goToLocalSlide = useCallback(
		(target: number) => {
			const nextSlide = Math.min(Math.max(target, 0), maxSlideIndex);
			if (nextSlide === presentationSnapshotRef.current.slideIndex) {
				return;
			}
			commitLocalPresentationChange(
				{ slideIndex: nextSlide, zoomState: DEFAULT_ZOOM_STATE },
				{ view: true },
			);
		},
		[commitLocalPresentationChange, maxSlideIndex],
	);

	const endDemo = useCallback(
		({ advance }: { advance: boolean }) => {
			endLocalDemo();
			if (advance) {
				stepLocalSlide(1);
			}
		},
		[endLocalDemo, stepLocalSlide],
	);

	const toggleDemo = useCallback(() => {
		if (isDemo) {
			endDemo({ advance: false });
			return;
		}

		void startDemo();
	}, [isDemo, endDemo, startDemo]);

	const enterFullscreen = useCallback(async (fromPresenter = false) => {
		try {
			await (presentationContainerRef.current ?? document.documentElement).requestFullscreen();
			setFullscreenPrompt(null);
		} catch {
			if (fromPresenter) {
				setFullscreenPrompt("requested");
				return;
			}
			toast.error("Could not enter fullscreen. Try again in this window.");
		}
	}, []);

	const toggleLocalFullscreen = useCallback(
		(fromPresenter = false) => {
			if (document.fullscreenElement) {
				void exitFullscreenQuietly();
				return;
			}
			if (fromPresenter && fullscreenPrompt === "requested") {
				setFullscreenPrompt(null);
				return;
			}
			void enterFullscreen(fromPresenter);
		},
		[enterFullscreen, fullscreenPrompt],
	);

	const toggleFullscreen = useCallback(() => {
		if (presenterDemoDeck && toggleAudienceFullscreen(presenterDemoDeck)) {
			return;
		}
		toggleLocalFullscreen();
	}, [presenterDemoDeck, toggleLocalFullscreen]);

	useEffect(() => {
		if (!isViewer) {
			return;
		}
		const handleFullscreenRequest = (event: MessageEvent<unknown>) => {
			if (
				event.source !== null &&
				event.source === window.opener &&
				event.origin === window.location.origin &&
				event.data === TOGGLE_AUDIENCE_FULLSCREEN
			) {
				toggleLocalFullscreen(true);
			}
		};
		window.addEventListener("message", handleFullscreenRequest);
		return () => window.removeEventListener("message", handleFullscreenRequest);
	}, [isViewer, toggleLocalFullscreen]);

	const applyPresentationMerge = useEffectEvent((result: PresentationMergeResult) => {
		presentationClockRef.current = result.clock;
		presentationSnapshotRef.current = result.snapshot;

		if (result.changed.slideIndex) {
			setSlideIndex(result.snapshot.slideIndex);
		}
		if (result.changed.blanked) {
			setIsBlanked(result.snapshot.blanked);
		}
		if (result.changed.demo) {
			setIsDemo(result.snapshot.demo);
		}
		if (result.changed.zoomState) {
			setZoomState(result.snapshot.zoomState);
		}
		if (result.changed.laserState) {
			setLaserState(result.snapshot.laserState);
		}

		// Drop superseded blanking/demo ownership from our own awareness state so closing
		// another presenter cannot revive an older value.
		if (
			result.supersededLocalControl &&
			lastLocalAwarenessStateRef.current &&
			selectedFile?.type === "markdown"
		) {
			const refreshed = buildAwarenessPresentationState(
				selectedFile.id,
				presenceUser.userId,
				isViewer,
				result.snapshot,
				result.clock,
				lastLocalAwarenessStateRef.current.updatedAt,
			);
			lastLocalAwarenessStateRef.current = refreshed;
			collab.awareness?.setLocalStateField("presentation", refreshed);
		}

		// Notify same-device windows when a remote awareness owner disconnects so a clean screen
		// that received the state over BroadcastChannel also unblanks or exits demo.
		if (
			selectedFile?.type === "markdown" &&
			(result.releasedAwarenessControls.blankedUpdatedAt > 0 ||
				result.releasedAwarenessControls.demoUpdatedAt > 0)
		) {
			presentationChannelRef.current?.postMessage({
				type: "release",
				fileId: selectedFile.id,
				blankedUpdatedAt: result.releasedAwarenessControls.blankedUpdatedAt,
				demoUpdatedAt: result.releasedAwarenessControls.demoUpdatedAt,
			} satisfies PresentationChannelMessage);
		}
	});

	const handlePresentationChannelMessage = useEffectEvent(
		(channel: BroadcastChannel, fileId: string, data: unknown) => {
			const message = parsePresentationChannelMessage(data);
			if (!message) {
				return;
			}

			if (message.type === "sync-request") {
				const reply = createSyncSnapshotChannelMessage(
					fileId,
					presenceUser.userId,
					presentationSnapshotRef.current,
					presentationClockRef.current,
				);
				if (reply) {
					channel.postMessage(reply);
				}
				return;
			}

			if (message.type === "release") {
				const merged = mergeIncomingChannelRelease(
					message,
					fileId,
					presentationSnapshotRef.current,
					presentationClockRef.current,
				);
				applyPresentationMerge(merged);
				return;
			}

			const merged = mergeIncomingChannelMessage(
				message,
				fileId,
				presentationSnapshotRef.current,
				presentationClockRef.current,
			);
			applyPresentationMerge(merged);
		},
	);

	// Sync presenter and clean screen windows on the same device directly via BroadcastChannel
	// so slide navigation, blanking, demo, zoom, and laser stay instant even if the WebSocket drops.
	useEffect(() => {
		if (
			!isPresentation ||
			selectedFile?.type !== "markdown" ||
			typeof BroadcastChannel !== "function"
		) {
			return;
		}

		const fileId = selectedFile.id;
		const channel = new BroadcastChannel(presentationSyncChannelName(id, fileId));
		presentationChannelRef.current = channel;

		const onMessage = (event: MessageEvent<unknown>) => {
			handlePresentationChannelMessage(channel, fileId, event.data);
		};

		channel.addEventListener("message", onMessage);
		channel.postMessage({ type: "sync-request" } satisfies PresentationChannelMessage);

		return () => {
			channel.removeEventListener("message", onMessage);
			channel.close();
			if (presentationChannelRef.current === channel) {
				presentationChannelRef.current = null;
			}
		};
	}, [id, isPresentation, selectedFile?.id, selectedFile?.type]);

	const handlePresentationAwarenessChange = useEffectEvent(
		(awareness: NonNullable<typeof collab.awareness>, fileId: string) => {
			const peerStates: PresentationSyncState[] = [];
			for (const [clientId, state] of awareness.getStates().entries()) {
				if (clientId === awareness.clientID) {
					continue;
				}
				const parsed = parsePresentationSyncState(
					(state as { presentation?: unknown }).presentation,
				);
				if (parsed) {
					peerStates.push(parsed);
				}
			}

			const merged = mergeIncomingAwarenessStates(
				peerStates,
				fileId,
				presentationSnapshotRef.current,
				presentationClockRef.current,
				{ connected: collab.isSynced() },
			);
			applyPresentationMerge(merged);
		},
	);

	useEffect(() => {
		const awareness = collab.awareness;
		if (!awareness) {
			return;
		}

		if (!isPresentation || selectedFile?.type !== "markdown") {
			awareness.setLocalStateField("presentation", null);
			return;
		}

		const fileId = selectedFile.id;
		if (lastLocalAwarenessStateRef.current?.fileId === fileId) {
			awareness.setLocalStateField("presentation", lastLocalAwarenessStateRef.current);
		}

		const onAwarenessChange = () => {
			handlePresentationAwarenessChange(awareness, fileId);
		};

		onAwarenessChange();
		awareness.on("change", onAwarenessChange);

		return () => {
			awareness.off("change", onAwarenessChange);
			awareness.setLocalStateField("presentation", null);
		};
	}, [collab.awareness, isPresentation, selectedFile?.id, selectedFile?.type]);

	useHotkeys(
		[
			{
				hotkey: "ArrowRight",
				callback: () => stepLocalSlide(1),
			},
			{
				hotkey: "ArrowDown",
				callback: () => stepLocalSlide(1),
			},
			{
				hotkey: "PageDown",
				callback: () => stepLocalSlide(1),
			},
			{
				hotkey: "Space",
				callback: () => stepLocalSlide(1),
			},
			{
				hotkey: "ArrowLeft",
				callback: () => stepLocalSlide(-1),
			},
			{
				hotkey: "ArrowUp",
				callback: () => stepLocalSlide(-1),
			},
			{
				hotkey: "PageUp",
				callback: () => stepLocalSlide(-1),
			},
			{
				hotkey: "F",
				callback: (event) => {
					if (!event.repeat) {
						toggleFullscreen();
					}
				},
			},
			{
				// Blank the audience display and keep the presenter view visible.
				hotkey: "B",
				callback: toggleBlanked,
			},
			{
				hotkey: "L",
				callback: (event) => {
					if (event.repeat) {
						return;
					}
					if (!isViewer) {
						toggleDemo();
						return;
					}
					if (demoDeck && isDemo) {
						stopDemoFromAudience(demoDeck);
					}
				},
				options: { enabled: !isViewer || isDemo },
			},
			{
				hotkey: "Escape",
				callback: () => {
					if (document.fullscreenElement) {
						void exitFullscreenQuietly();
						return;
					}
					if (isViewer && window.opener) {
						window.close();
						return;
					}

					void navigate({
						to: "/presentations/$id",
						params: { id },
						replace: true,
					});
				},
			},
		],
		{ enabled: isPresentation, conflictBehavior: "allow" },
	);

	if (isPresentation) {
		const viewerUrl = `/presentations/${id}?mode=viewer&slide=${displaySlideIndex}${selectedFile?.id ? `&file=${encodeURIComponent(selectedFile.id)}` : ""}`;
		const frame = (
			<PresentationFrame
				markdown={renderedMarkdown}
				slides={slides}
				slideIndex={slideIndex}
				zoomState={zoomState}
				onZoomChange={handleLocalZoomChange}
				laserState={laserState}
				onLaserChange={handleLocalLaserChange}
				presenterUsers={presenterUsers}
				showSpeakerNotes={!isViewer}
				demoActive={isDemo}
				demoContainer={isViewer ? null : demoContainer}
				onDemoStart={toggleDemo}
				onDemoEnd={endDemo}
				onToggleFullscreen={toggleFullscreen}
				onHasSpeakerNotesChange={handleHasSpeakerNotesChange}
				className="h-full w-full"
			/>
		);

		if (isViewer) {
			return (
				<div
					ref={presentationContainerRef}
					className="relative h-svh w-svw overflow-hidden bg-black text-white"
				>
					{frame}
					{isBlanked && (
						<div className="absolute inset-0 z-40 flex select-none flex-col items-center justify-center gap-3 bg-black">
							<PauseIcon aria-hidden className="size-10 text-white/70" />
							<p className="text-sm text-white/70">Presentation paused</p>
						</div>
					)}
					{demoDeck && <DemoAudienceVideo key={demoDeck} deck={demoDeck} blanked={isBlanked} />}
					{fullscreenPrompt && (
						<div
							className="absolute inset-0 z-50 flex cursor-pointer flex-col items-center justify-center gap-3 bg-black/70"
							onClick={() => void enterFullscreen()}
						>
							<p className="select-none text-xl font-medium text-white">
								Click to enter fullscreen
							</p>
							<p className="select-none text-sm text-white/50">Press Esc to exit</p>
						</div>
					)}
				</div>
			);
		}

		return (
			<div
				ref={presentationContainerRef}
				className="grid h-svh w-svw grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden bg-background"
			>
				<div className="flex items-center justify-between gap-2 overflow-x-auto px-4 py-3 md:gap-3">
					<Tooltip>
						<TooltipTrigger
							render={
								<Button
									variant="secondary"
									size="sm"
									className="tabular-nums"
									onClick={() => goToLocalSlide(0)}
								>
									Slide {displaySlideIndex + 1}/{Math.max(slideCount, 1)}
								</Button>
							}
						/>
						<TooltipContent>Back to first slide</TooltipContent>
					</Tooltip>
					<div className="flex items-center gap-1 md:gap-2">
						<HelpDialog triggerClassName="max-md:hidden" />
						<PresentationTimer />
						<Separator orientation="vertical" />
						<Tooltip>
							<TooltipTrigger
								render={
									<Button
										type="button"
										variant={isBlanked ? "default" : "secondary"}
										size="icon"
										className="md:h-7 md:w-auto md:gap-1 md:px-2 md:text-xs/relaxed"
										aria-label={isBlanked ? "Resume audience screen" : "Blank audience screen"}
										onClick={toggleBlanked}
									>
										<MonitorOffIcon />
										<span className="hidden md:inline">
											{isBlanked ? "Resume screen" : "Blank screen"}
										</span>
									</Button>
								}
							/>
							<TooltipContent>
								{isBlanked ? "Resume audience screen (B)" : "Blank audience screen (B)"}
							</TooltipContent>
						</Tooltip>
						<Tooltip>
							<TooltipTrigger
								render={
									<Button
										type="button"
										variant={isDemo ? "default" : "secondary"}
										size="icon"
										className="md:h-7 md:w-auto md:gap-1 md:px-2 md:text-xs/relaxed"
										aria-label={isDemo ? "End live demo" : "Start live demo"}
										onClick={toggleDemo}
									>
										<LaptopIcon />
										<span className="hidden md:inline">{isDemo ? "End demo" : "Live demo"}</span>
									</Button>
								}
							/>
							<TooltipContent>
								{isDemo ? "End live demo (L)" : "Start live demo (L)"}
							</TooltipContent>
						</Tooltip>
						<Button
							type="button"
							variant="secondary"
							size="icon"
							className="md:h-7 md:w-auto md:gap-1 md:px-2 md:text-xs/relaxed"
							aria-label="Open clean screen"
							onClick={() => window.open(viewerUrl, "_blank", "popup")}
						>
							<MonitorPlayIcon />
							<span className="hidden md:inline">Open clean screen</span>
						</Button>
						<Tooltip>
							<TooltipTrigger
								render={
									<Button
										type="button"
										variant="secondary"
										size="icon"
										aria-label="Toggle fullscreen"
										aria-keyshortcuts="F"
										onClick={toggleFullscreen}
									>
										<MaximizeIcon />
									</Button>
								}
							/>
							<TooltipContent>Toggle fullscreen (F)</TooltipContent>
						</Tooltip>
						<Button
							type="button"
							variant="secondary"
							size="icon"
							className="md:h-7 md:w-auto md:gap-1 md:px-2 md:text-xs/relaxed"
							aria-label="End presentation"
							onClick={() =>
								void navigate({
									to: "/presentations/$id",
									params: { id },
									replace: true,
								})
							}
						>
							<XIcon />
							<span className="hidden md:inline">End presentation</span>
						</Button>
					</div>
				</div>

				<div className="relative min-h-0">
					{frame}
					{isBlanked ? (
						<div className="pointer-events-none absolute inset-x-0 top-3 z-10 flex justify-center">
							<span className="inline-flex items-center gap-1.5 rounded-md border border-white/15 bg-black/85 px-3 py-1.5 text-xs font-medium text-white">
								Audience screen is blanked — press{" "}
								<Kbd className="border-white/20 bg-white/15 text-white shadow-none">B</Kbd> to
								resume
							</span>
						</div>
					) : (
						isDemo && (
							<div className="pointer-events-none absolute inset-x-0 top-3 z-10 flex justify-center">
								<span className="inline-flex items-center gap-1.5 rounded-md border border-destructive/40 bg-destructive px-3 py-1.5 text-xs font-medium text-white">
									{isSharingDemo
										? "Demo shared to the audience screen — stop sharing or press L to return"
										: "Live demo running — press L to return"}
								</span>
							</div>
						)
					)}
				</div>

				<div className="flex justify-between gap-3 px-4 py-3">
					<Button
						type="button"
						variant="secondary"
						className="max-md:h-14 max-md:flex-1 max-md:text-base"
						onClick={() => stepLocalSlide(-1)}
						disabled={displaySlideIndex <= 0}
					>
						<ChevronLeftIcon />
						Previous
					</Button>
					<Button
						type="button"
						variant="secondary"
						className="max-md:h-14 max-md:flex-1 max-md:text-base"
						onClick={() => stepLocalSlide(1)}
						disabled={displaySlideIndex >= maxSlideIndex}
					>
						Next
						<ChevronRightIcon />
					</Button>
				</div>
			</div>
		);
	}

	return (
		<div className="flex h-svh flex-col overflow-hidden bg-background text-foreground">
			<Navbar
				breadcrumb={{
					projectName: project?.name ?? null,
					fileName: selectedFile?.label ?? null,
					folderId: folderId ?? undefined,
					status: collab.status,
				}}
				actions={
					<>
						<ProjectGitControls
							projectId={id}
							canWrite={!readOnly}
							onSynced={() => void projectFiles.reload()}
							onSyncStateChange={setLocalGitSyncActive}
						/>
						<PresenceAvatars
							awareness={projectPresenceAwareness}
							onParticipantClick={handleParticipantClick}
						/>
						<ManageProjectCollaborator projectId={id} />
						<PresentationActions
							projectId={id}
							selectedFileId={previewFile?.id ?? null}
							fileLabel={previewFile?.label ?? null}
						/>
					</>
				}
			/>
			<QuickFindDialog
				open={quickFindOpen}
				onOpenChange={setQuickFindOpen}
				lines={sourceLines.length ? slideLines : []}
				headings={navigationHeadings}
				files={files}
				onSlide={jumpToSlide}
				onFile={setSelectedFile}
			/>
			<main
				ref={mainRef}
				className={cn(
					"grid min-h-0 flex-1 grid-cols-1 overflow-hidden max-lg:grid-rows-[auto_minmax(0,3fr)_minmax(0,2fr)]",
					"lg:grid-cols-[var(--sidebar-col)_0px_minmax(0,1fr)_0px_var(--preview-col)]",
				)}
				style={
					{
						"--sidebar-col": sidebarOpen
							? `min(${sidebarWidth}px, 40vw)`
							: `${SIDEBAR_COLLAPSED_WIDTH}px`,
						"--preview-col":
							previewWidth === null
								? `minmax(${PREVIEW_MIN_WIDTH}px, 42%)`
								: `min(${previewWidth}px, 60%)`,
					} as React.CSSProperties
				}
			>
				<FileSidebar
					workspace={projectFiles}
					sidebarOpen={sidebarOpen}
					setSidebarOpen={setSidebarOpen}
					width={sidebarWidth}
					isResizing={sidebarResizing}
					onResetPaneLayout={resetPaneLayout}
					themeNames={themeNames}
					currentTheme={currentTheme}
					onThemeChange={handleThemeChange}
					themeSelectDisabled={!themeText}
					onProjectDeleted={() => {
						void navigate({ to: "/", replace: true });
					}}
					searchPanel={<SearchPanel key={id} {...projectSearch} />}
					outlinePanel={
						<OutlinePanel
							items={outlineItems}
							isMarkdown={isMarkdownDeckFile(selectedFile)}
							presenterUsers={presenterUsers}
							onSelectLine={(line) => editorPaneRef.current?.jumpToLine(line)}
						/>
					}
					slidesPanel={
						<SlideOverviewPanel
							markdown={renderedMarkdown}
							slides={slides}
							deckFileId={previewFile?.id ?? null}
							presenterUsers={presenterUsers}
							slideLines={slideLines}
							activeIndex={activeSlide ?? -1}
							canEdit={canEditSlides}
							editHint={slideEditHint}
							onSelectSlide={jumpToSlide}
							onEdit={handleSlideEdit}
						/>
					}
					onQuickFind={() => setQuickFindOpen(true)}
				/>

				<PaneResizeHandle
					label="Resize sidebar"
					onResize={resizeSidebar}
					onNudge={nudgeSidebar}
					onReset={() => setSidebarWidth(SIDEBAR_DEFAULT_WIDTH)}
					onResizingChange={setSidebarResizing}
					disabled={!sidebarOpen}
				/>

				<Suspense>
					<EditorPane
						ref={editorPaneRef}
						projectId={id}
						label={selectedFile?.label ?? null}
						fileId={selectedFile?.id ?? null}
						slideStarts={hasIncludes ? undefined : outlineSlideContext?.startLines}
						projectFileIds={projectFileIds}
						files={files}
						themeNames={themeNames}
						projectThemes={projectThemes}
						yText={syncedYText}
						awareness={collab.awareness}
						undoManager={collab.undoManager}
						readOnly={collab.readOnly}
						onUploadImages={uploadDroppedImages}
						onOpenFile={(targetFileId) => {
							const targetFile = files.find((file) => file.id === targetFileId);
							if (targetFile && isEditableDeckFile(targetFile)) {
								setSelectedFile(targetFile);
							}
						}}
						onPreviewImage={(targetFileId) => {
							const targetFile = files.find((file) => file.id === targetFileId);
							if (targetFile) {
								setPreviewImageFile(targetFile);
							}
						}}
						initialPosition={resume}
						onCursorLineChange={setCursorLine}
					/>
				</Suspense>

				<PaneResizeHandle
					label="Resize preview"
					onResize={resizePreview}
					onNudge={nudgePreview}
					onReset={() => setPreviewWidth(null)}
				/>

				<Suspense>
					<PreviewPane
						slides={slides}
						label={previewFile?.label ?? null}
						projectId={id}
						selectedFileId={previewFile?.id ?? null}
						followSlideIndex={activeSlide ?? followSlideIndex}
						onSlideDoubleClick={(index) => {
							if (!isEditingPreviewFile) {
								return;
							}

							jumpToSlide(index);
						}}
					/>
				</Suspense>
			</main>
			<ImagePreviewDialog
				workspace={projectFiles}
				file={previewImageFile}
				onOpenChange={(open) => {
					if (!open) {
						setPreviewImageFile(null);
					}
				}}
			/>
		</div>
	);
}
