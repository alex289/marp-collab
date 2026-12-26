type SlidePresenterComments = {
	presenter: string | null;
	/** `null` when the slide has no demo marker, otherwise the (possibly empty) demo title. */
	demo: string | null;
	speakerNotes: string[];
};

export type PresenterUser = {
	name: string;
	image: string | null;
};

export type PresenterBadge = {
	name: string;
	initials: string;
	image: string | null;
	color: string;
};

const USER_COLOR_PALETTE = [
	"#f97316",
	"#16a34a",
	"#0ea5e9",
	"#e11d48",
	"#0891b2",
	"#ca8a04",
] as const;

/** Darker Tailwind 700 tones so white initials pass WCAG AA (>= 4.5:1) contrast. */
const PRESENTER_BADGE_PALETTE = [
	"#c2410c",
	"#15803d",
	"#0369a1",
	"#be123c",
	"#0e7490",
	"#a16207",
] as const;

const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const baseCollator = new Intl.Collator(undefined, { sensitivity: "base" });
const pictographicPattern = /[\p{Extended_Pictographic}\p{Regional_Indicator}]/u;

function hashString(value: string): number {
	let hash = 0;
	for (let index = 0; index < value.length; index += 1) {
		hash = (hash << 5) - hash + value.charCodeAt(index);
		hash |= 0;
	}
	return Math.abs(hash);
}

export function getUserColor(seed: string): string {
	return USER_COLOR_PALETTE[hashString(seed) % USER_COLOR_PALETTE.length] ?? "#0ea5e9";
}

export function getPresenterBadgeColor(name: string): string {
	const normalized = name.trim().toLowerCase();
	return (
		PRESENTER_BADGE_PALETTE[hashString(normalized) % PRESENTER_BADGE_PALETTE.length] ?? "#0369a1"
	);
}

function firstGrapheme(value: string): string {
	for (const { segment } of graphemeSegmenter.segment(value)) {
		return segment;
	}
	return "";
}

function singleInitial(word: string): string {
	const grapheme = firstGrapheme(word);
	if (!grapheme) {
		return "";
	}
	if (pictographicPattern.test(grapheme)) {
		return grapheme;
	}
	// Take the first grapheme after uppercasing so ligatures like ß -> SS stay a single letter.
	return firstGrapheme(grapheme.toUpperCase());
}

export function getPresenterInitials(name: string): string {
	const parts = name.trim().split(/\s+/).filter(Boolean);
	if (parts.length === 0) {
		return "";
	}

	const first = singleInitial(parts[0]);
	if (parts.length === 1 || pictographicPattern.test(first)) {
		return first;
	}

	const last = singleInitial(parts.at(-1) ?? "");
	return pictographicPattern.test(last) ? first : `${first}${last}`;
}

/**
 * Only the first line of a demo marker is shown to the audience. Any remaining
 * lines in that comment stay in the speaker notes.
 */
export function parseSlidePresenterComments(comments: readonly string[]): SlidePresenterComments {
	let presenter: string | null = null;
	let demo: string | null = null;
	const speakerNotes: string[] = [];

	for (const rawComment of comments) {
		const comment = rawComment.trim();

		if (!comment) {
			continue;
		}

		const presenterKey = /^presenter\s*:/i.exec(comment)?.[0];
		const presenterName = presenterKey && comment.slice(presenterKey.length).trim();

		if (presenterName && !/[\n\r]/.test(presenterName)) {
			presenter ??= presenterName;
			continue;
		}

		const demoMatch = /^demo(?:[ \t]*:([^\n]*))?(?:\n([\s\S]*))?$/i.exec(comment);
		if (demoMatch && demo === null) {
			demo = demoMatch[1]?.trim() ?? "";
			const notes = demoMatch[2]?.trim();
			if (notes) {
				speakerNotes.push(notes);
			}
			continue;
		}

		speakerNotes.push(comment);
	}

	return {
		presenter,
		demo,
		speakerNotes,
	};
}

/** Returns the next presenter only when the following slide is a handoff. */
export function getNextPresenterChange(
	currentPresenter: string | null,
	nextPresenter: string | null,
): string | null {
	if (!currentPresenter || !nextPresenter) {
		return null;
	}

	return baseCollator.compare(currentPresenter, nextPresenter) === 0 ? null : nextPresenter;
}

export function findPresenterImage(
	presenter: string | null,
	users: readonly PresenterUser[],
): string | null {
	if (!presenter) {
		return null;
	}

	return (
		users.find((user) => user.image && baseCollator.compare(user.name, presenter) === 0)?.image ??
		null
	);
}

export function resolvePresenterBadge(
	presenter: string | null,
	users: readonly PresenterUser[],
	baseUrl?: string,
): PresenterBadge | null {
	const name = presenter?.trim();
	if (!name) {
		return null;
	}

	const rawImage = findPresenterImage(name, users);

	return {
		name,
		initials: getPresenterInitials(name),
		image: resolveSafePresenterImageUrl(rawImage, baseUrl),
		color: getPresenterBadgeColor(name),
	};
}

export function resolveSafePresenterImageUrl(
	image: string | null,
	baseUrl?: string,
): string | null {
	const trimmed = image?.trim();
	if (!trimmed) {
		return null;
	}

	if (/^data:image\//i.test(trimmed)) {
		return trimmed;
	}

	try {
		const resolved = baseUrl ? new URL(trimmed, baseUrl) : new URL(trimmed);
		return resolved.protocol === "https:" || resolved.protocol === "http:" ? resolved.href : null;
	} catch {
		return null;
	}
}
