import { z } from "zod/v4-mini";

const positiveInt = z.int().check(z.positive());

const visit = z.object({
	id: z.string(),
	file: z.string(),
	line: positiveInt,
	slide: positiveInt,
	total: positiveInt,
	opened: z.number(),
});
export type Visit = z.infer<typeof visit>;

const library = z.object({
	visits: z.array(visit),
	stars: z.array(z.string()),
	view: z.enum(["grid", "table"]),
	sort: z.enum(["opened", "created", "updated", "alphabetical"]),
});
export type Library = z.infer<typeof library>;

const KEY_PREFIX = "marp-collab:library:";
const VISIT_FLUSH_DELAY_MS = 500;

const libraryCache = new Map<string, Library>();
const pendingFlushes = new Map<string, ReturnType<typeof setTimeout>>();
let listenersAttached = false;

function key(userId: string) {
	return `${KEY_PREFIX}${userId}`;
}

function emptyLibrary(): Library {
	return { visits: [], stars: [], view: "grid", sort: "opened" };
}

function writeLibrary(userId: string, value: Library) {
	try {
		localStorage.setItem(key(userId), JSON.stringify(value));
	} catch {
		// Browsing and editing must still work when storage is full.
	}
}

export function flushLibrary(userId?: string) {
	if (userId !== undefined) {
		const timer = pendingFlushes.get(userId);
		if (timer !== undefined) {
			clearTimeout(timer);
			pendingFlushes.delete(userId);
			const cached = libraryCache.get(userId);
			if (cached) {
				writeLibrary(userId, cached);
			}
		}
		return;
	}

	for (const [pendingUserId, timer] of pendingFlushes) {
		clearTimeout(timer);
		const cached = libraryCache.get(pendingUserId);
		if (cached) {
			writeLibrary(pendingUserId, cached);
		}
	}
	pendingFlushes.clear();
}

function attachWindowListeners() {
	if (listenersAttached || typeof window === "undefined") {
		return;
	}
	listenersAttached = true;

	const flushAll = () => {
		flushLibrary();
	};
	window.addEventListener("pagehide", flushAll);
	window.addEventListener("beforeunload", flushAll);
	if (typeof document !== "undefined") {
		document.addEventListener("visibilitychange", () => {
			if (document.visibilityState === "hidden") {
				flushLibrary();
			}
		});
	}
	window.addEventListener("storage", (event) => {
		if (event.key === null) {
			for (const cachedUserId of libraryCache.keys()) {
				if (!pendingFlushes.has(cachedUserId)) {
					libraryCache.delete(cachedUserId);
				}
			}
			return;
		}
		if (event.key.startsWith(KEY_PREFIX)) {
			const affectedUserId = event.key.slice(KEY_PREFIX.length);
			if (!pendingFlushes.has(affectedUserId)) {
				libraryCache.delete(affectedUserId);
			}
		}
	});
}

export function readLibrary(userId: string): Library {
	attachWindowListeners();
	const cached = libraryCache.get(userId);
	if (cached) {
		return cached;
	}
	try {
		const raw = localStorage.getItem(key(userId));
		if (raw) {
			const parsed = library.safeParse(JSON.parse(raw));
			if (parsed.success) {
				libraryCache.set(userId, parsed.data);
				return parsed.data;
			}
		}
	} catch {
		// Storage can be disabled by the browser.
	}
	const fallback = emptyLibrary();
	libraryCache.set(userId, fallback);
	return fallback;
}

export function saveLibrary(userId: string, changes: Partial<Library>) {
	const next: Library = { ...readLibrary(userId), ...changes };
	libraryCache.set(userId, next);
	const timer = pendingFlushes.get(userId);
	if (timer !== undefined) {
		clearTimeout(timer);
		pendingFlushes.delete(userId);
	}
	writeLibrary(userId, next);
}

export function rememberVisit(userId: string, current: Visit) {
	const stored = readLibrary(userId);
	const visits = stored.visits.filter((entry) => entry.id !== current.id);
	const next: Library = { ...stored, visits: [current, ...visits.slice(0, 49)] };
	libraryCache.set(userId, next);

	const existingTimer = pendingFlushes.get(userId);
	if (existingTimer !== undefined) {
		clearTimeout(existingTimer);
	}
	pendingFlushes.set(
		userId,
		setTimeout(() => {
			pendingFlushes.delete(userId);
			const latest = libraryCache.get(userId);
			if (latest) {
				writeLibrary(userId, latest);
			}
		}, VISIT_FLUSH_DELAY_MS),
	);
}
