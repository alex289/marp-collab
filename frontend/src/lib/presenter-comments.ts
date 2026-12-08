type SlidePresenterComments = {
	presenter: string | null;
	/** `null` when the slide has no demo marker, otherwise the (possibly empty) demo title. */
	demo: string | null;
	speakerNotes: string[];
};

export type PresenterUser = {
	name: string;
	image: string | null;
	color?: string;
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

export function getPresenterInitials(name: string): string {
	const parts = name.trim().split(/\s+/).filter(Boolean);
	if (parts.length === 0) {
		return "";
	}

	const first = Array.from(parts[0])[0] ?? "";
	if (parts.length === 1) {
		return first.toUpperCase();
	}

	const last = Array.from(parts.at(-1) ?? "")[0] ?? "";
	return `${first}${last}`.toUpperCase();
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

		const match = /^presenter\s*:\s*(.+)$/i.exec(comment);
		const presenterName = match?.[1]?.trim();

		if (presenterName) {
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

	return currentPresenter.localeCompare(nextPresenter, undefined, { sensitivity: "base" }) === 0
		? null
		: nextPresenter;
}

export function findPresenterImage(
	presenter: string | null,
	users: readonly PresenterUser[],
): string | null {
	if (!presenter) {
		return null;
	}

	return (
		users.find(
			(user) =>
				user.image && user.name.localeCompare(presenter, undefined, { sensitivity: "base" }) === 0,
		)?.image ?? null
	);
}

export function resolvePresenterBadge(
	presenter: string | null,
	users: readonly PresenterUser[],
): PresenterBadge | null {
	const name = presenter?.trim();
	if (!name) {
		return null;
	}

	const matches = users.filter(
		(user) => user.name.localeCompare(name, undefined, { sensitivity: "base" }) === 0,
	);
	const image = matches.find((user) => user.image)?.image ?? null;
	const matchedColor = matches.find(
		(user) => user.color && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(user.color),
	)?.color;
	const color = matchedColor ?? getUserColor(name.toLowerCase());

	return {
		name,
		initials: getPresenterInitials(name),
		image,
		color,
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
