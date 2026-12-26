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

function key(userId: string) {
	return `marp-collab:library:${userId}`;
}

export function readLibrary(userId: string): Library {
	try {
		const raw = localStorage.getItem(key(userId));
		if (raw) {
			const parsed = library.safeParse(JSON.parse(raw));
			if (parsed.success) {
				return parsed.data;
			}
		}
	} catch {
		// Storage can be disabled by the browser.
	}
	return { visits: [], stars: [], view: "grid", sort: "opened" };
}

function writeLibrary(userId: string, value: Library) {
	try {
		localStorage.setItem(key(userId), JSON.stringify(value));
	} catch {
		// Browsing and editing must still work when storage is full.
	}
}

export function saveLibrary(userId: string, changes: Partial<Library>) {
	writeLibrary(userId, { ...readLibrary(userId), ...changes });
}

export function rememberVisit(userId: string, current: Visit) {
	const stored = readLibrary(userId);
	const visits = stored.visits.filter((entry) => entry.id !== current.id);
	writeLibrary(userId, { ...stored, visits: [current, ...visits.slice(0, 49)] });
}
