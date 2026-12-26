import { cn } from "@/lib/utils";
import { API_URL } from "@/lib/config";
import { useEffect, useRef, useState } from "react";

const covers = [
	[
		"from-blue-950 to-indigo-900 text-indigo-50",
		"rounded-full border-indigo-300/30 ring-indigo-200/20",
	],
	[
		"from-orange-200 to-orange-300 text-orange-950",
		"rotate-30 rounded-[15%] border-orange-700/25 ring-orange-800/20",
	],
	[
		"from-lime-100 to-emerald-100 text-emerald-950",
		"rounded-t-full -rotate-30 border-emerald-800/20 ring-emerald-600/15",
	],
	["from-sky-100 to-indigo-100 text-slate-800", "rounded-full border-sky-700/15 ring-sky-600/10"],
	[
		"from-purple-100 to-violet-200 text-violet-950",
		"rotate-45 border-violet-700/20 ring-violet-600/15",
	],
];

// Cache cover blob URLs across view/filter/folder switches for instant display while
// always revalidating against the server's ETag on mount, and serialize fetches so a
// single tab requests at most one uncached cover render at a time.
const MAX_CACHED_COVERS = 128;

type CachedCoverEntry = {
	url: string;
	etag: string | null;
};

const coverUrlCache = new Map<string, CachedCoverEntry>();
const inFlightCovers = new Map<string, Promise<string | undefined>>();
const activeSubscribers = new Map<string, number>();
const activeControllers = new Map<string, AbortController>();
let pendingQueue: Promise<void> = Promise.resolve();
let coverCacheGeneration = 0;

export function clearPresentationCoverCache() {
	coverCacheGeneration += 1;
	for (const controller of activeControllers.values()) {
		controller.abort();
	}
	activeControllers.clear();
	inFlightCovers.clear();
	for (const entry of coverUrlCache.values()) {
		URL.revokeObjectURL(entry.url);
	}
	coverUrlCache.clear();
}

function enqueueCoverFetch<T>(run: () => Promise<T>): Promise<T> {
	const previous = pendingQueue;
	let release!: () => void;
	pendingQueue = new Promise<void>((resolve) => {
		release = resolve;
	});
	return (async () => {
		await previous;
		try {
			return await run();
		} finally {
			release();
		}
	})();
}

function rememberCover(projectId: string, url: string, etag: string | null) {
	const existing = coverUrlCache.get(projectId);
	if (existing) {
		coverUrlCache.delete(projectId);
		if (existing.url !== url) {
			URL.revokeObjectURL(existing.url);
		}
	} else if (coverUrlCache.size >= MAX_CACHED_COVERS) {
		const oldestKey = coverUrlCache.keys().next().value;
		if (oldestKey !== undefined) {
			const oldest = coverUrlCache.get(oldestKey);
			coverUrlCache.delete(oldestKey);
			if (oldest) {
				URL.revokeObjectURL(oldest.url);
			}
		}
	}
	coverUrlCache.set(projectId, { url, etag });
}

function hasSubscribers(projectId: string): boolean {
	return (activeSubscribers.get(projectId) ?? 0) > 0;
}

function addCoverSubscriber(projectId: string): void {
	activeSubscribers.set(projectId, (activeSubscribers.get(projectId) ?? 0) + 1);
}

function removeCoverSubscriber(projectId: string): void {
	const next = (activeSubscribers.get(projectId) ?? 0) - 1;
	if (next > 0) {
		activeSubscribers.set(projectId, next);
		return;
	}
	activeSubscribers.delete(projectId);
	const controller = activeControllers.get(projectId);
	if (controller) {
		controller.abort();
		activeControllers.delete(projectId);
	}
}

function fetchCoverUrl(projectId: string): Promise<string | undefined> {
	const existing = inFlightCovers.get(projectId);
	if (existing) {
		return existing;
	}

	const generation = coverCacheGeneration;
	const request = (async () => {
		try {
			return await enqueueCoverFetch(async () => {
				for (let attempt = 0; attempt < 2; attempt += 1) {
					if (generation !== coverCacheGeneration || !hasSubscribers(projectId)) {
						return undefined;
					}
					const controller = new AbortController();
					activeControllers.set(projectId, controller);
					try {
						const response = await fetch(
							`${API_URL}/projects/${encodeURIComponent(projectId)}/cover`,
							{
								signal: AbortSignal.any([controller.signal, AbortSignal.timeout(35_000)]),
							},
						);
						if (response.status === 429 && attempt === 0) {
							await new Promise<void>((resolve) => {
								const timer = window.setTimeout(resolve, 1500);
								controller.signal.addEventListener(
									"abort",
									() => {
										window.clearTimeout(timer);
										resolve();
									},
									{ once: true },
								);
							});
							continue;
						}
						if (response.status === 204) {
							const stale = coverUrlCache.get(projectId);
							if (stale) {
								coverUrlCache.delete(projectId);
								URL.revokeObjectURL(stale.url);
							}
							return undefined;
						}
						if (response.status !== 200 || generation !== coverCacheGeneration) {
							return undefined;
						}
						const etag = response.headers.get("ETag");
						const cached = coverUrlCache.get(projectId);
						if (cached && etag && cached.etag === etag) {
							return cached.url;
						}
						const blob = await response.blob();
						if (generation !== coverCacheGeneration) {
							return undefined;
						}
						const url = URL.createObjectURL(blob);
						rememberCover(projectId, url, etag);
						return url;
					} catch {
						return undefined;
					} finally {
						if (activeControllers.get(projectId) === controller) {
							activeControllers.delete(projectId);
						}
					}
				}
				return undefined;
			});
		} finally {
			if (generation === coverCacheGeneration) {
				inFlightCovers.delete(projectId);
			}
		}
	})();

	inFlightCovers.set(projectId, request);
	return request;
}

const visibilityCallbacks = new WeakMap<Element, (isVisible: boolean) => void>();
let sharedObserver: IntersectionObserver | null = null;

function observeVisibility(
	element: Element,
	onVisibilityChange: (isVisible: boolean) => void,
): () => void {
	if (!sharedObserver && typeof IntersectionObserver !== "undefined") {
		sharedObserver = new IntersectionObserver((entries) => {
			for (const entry of entries) {
				visibilityCallbacks.get(entry.target)?.(entry.isIntersecting);
			}
		});
	}
	if (!sharedObserver) {
		onVisibilityChange(true);
		return () => onVisibilityChange(false);
	}
	visibilityCallbacks.set(element, onVisibilityChange);
	sharedObserver.observe(element);
	return () => {
		visibilityCallbacks.delete(element);
		sharedObserver?.unobserve(element);
	};
}

export function PresentationCover({
	projectId,
	name,
	className,
}: {
	projectId: string;
	name: string;
	className?: string;
}) {
	const [paper, motif] = covers[projectId.charCodeAt(0) % covers.length];
	const ref = useRef<HTMLDivElement>(null);
	const [loaded, setLoaded] = useState<{ projectId: string; url: string } | null>(null);
	const src = loaded?.projectId === projectId ? loaded.url : coverUrlCache.get(projectId)?.url;

	useEffect(() => {
		const target = ref.current;
		if (!target) {
			return;
		}
		let cancelled = false;
		let subscribed = false;
		let validated = false;

		const unsubscribe = () => {
			if (subscribed) {
				subscribed = false;
				removeCoverSubscriber(projectId);
			}
		};

		const load = async () => {
			const url = await fetchCoverUrl(projectId);
			if (cancelled) {
				return;
			}
			if (url) {
				validated = true;
				setLoaded({ projectId, url });
				unsubscribe();
			} else if (!coverUrlCache.has(projectId)) {
				setLoaded(null);
			}
		};

		const unobserve = observeVisibility(target, (isVisible) => {
			if (cancelled || validated) {
				return;
			}
			if (isVisible) {
				if (!subscribed) {
					subscribed = true;
					addCoverSubscriber(projectId);
					void load();
				}
			} else {
				unsubscribe();
			}
		});

		return () => {
			cancelled = true;
			unobserve();
			unsubscribe();
		};
	}, [projectId]);
	return (
		<div
			ref={ref}
			aria-hidden="true"
			className={cn(
				"@container grid aspect-video place-items-center overflow-hidden rounded-[inherit] bg-muted",
				className,
			)}
		>
			{src ? (
				<img src={src} alt="" draggable={false} className="size-full object-contain" />
			) : (
				<div
					className={cn(
						"relative flex size-full items-center overflow-hidden bg-linear-to-br px-[8%]",
						paper,
					)}
				>
					<div
						className={cn(
							"absolute -right-[17%] -bottom-[65%] aspect-square w-[75%] border-[6cqw] ring-[5cqw]",
							motif,
						)}
					/>
					<span
						data-title={name}
						className="before:content-[attr(data-title)] relative line-clamp-3 text-[7cqw] leading-tight font-semibold tracking-tight wrap-anywhere"
					/>
				</div>
			)}
		</div>
	);
}
