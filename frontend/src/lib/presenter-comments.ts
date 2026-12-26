import { getUserAvatarBackground, getUserInitials } from "./user-avatar.ts";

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
	background: string;
};

const baseCollator = new Intl.Collator(undefined, { sensitivity: "base" });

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
		initials: getUserInitials(name, 1),
		image: resolveSafePresenterImageUrl(rawImage, baseUrl),
		background: getUserAvatarBackground(name),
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
