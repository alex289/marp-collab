import {
	findPresenterImage,
	parseSlidePresenterComments,
	type PresenterUser,
} from "./presenter-comments.ts";

type SlideToken = {
	type: string;
	content: string;
	hidden?: boolean;
	children?: SlideToken[] | null;
};

/** What the audience sees on a slide, without its header, footer and comments. */
export type SlideContent = {
	headings: string[];
	body: string;
	hasMedia: boolean;
	hasTitleClass: boolean;
};

type SlideEstimate = {
	seconds: number;
	/** Title slides introduce what follows, so a presenter should not hand over right after one. */
	isTitle: boolean;
};

export type PresenterPart = {
	/** 0-based index of the first slide. */
	start: number;
	/** Exclusive. */
	end: number;
	seconds: number;
};

const WORDS_PER_MINUTE = 130;
const TITLE_SECONDS = 15;
const SLIDE_SECONDS = 30;
const MAX_BODY_SECONDS = 90;
const DEMO_SECONDS = 180;
/** Moves a handoff off a title slide unless that costs more than a minute of balance. */
const TITLE_HANDOFF_COST = 60 ** 2;

const titleClass = /^[ \t]*_class[ \t]*:.*title/im;
const mediaTag = /<(?:img|video|audio|iframe|svg|canvas)\b/i;
const htmlTag = /<[^<>]*>/g;
const demoHeading = /^(?:\d+\.?\s+)?(?:live[ -]?)?demo(?:nstration)?s?(?![\p{L}\p{N}])/iu;
const wordSegmenter = new Intl.Segmenter(undefined, { granularity: "word" });
const nameCollator = new Intl.Collator(undefined, { sensitivity: "base" });
const isSamePresenter = (a: string, b: string) => nameCollator.compare(a, b) === 0;

export function readSlideContent(tokens: readonly SlideToken[]): SlideContent {
	const headings: string[] = [];
	const body: string[] = [];
	let hasMedia = false;
	let hasTitleClass = false;
	let region: "heading" | "body" | "margin" = "body";

	function readText({ type, content, hidden, children }: SlideToken): string {
		if (type === "marpit_comment") {
			hasTitleClass ||= titleClass.test(content);
			return "";
		}
		if (hidden) {
			return "";
		}
		if (type === "inline") {
			return (children ?? []).map(readText).join("");
		}
		if (type === "image" || type === "marp_mermaid") {
			hasMedia = true;
			return "";
		}
		if (type === "html_block" || type === "html_inline") {
			hasMedia ||= mediaTag.test(content);
			return content.replace(htmlTag, " ");
		}
		return type === "softbreak" || type === "hardbreak" ? " " : content;
	}

	for (const token of tokens) {
		if (token.type === "heading_open") {
			region = "heading";
		} else if (token.type === "marpit_header_open" || token.type === "marpit_footer_open") {
			region = "margin";
		} else if (/^(?:heading|marpit_header|marpit_footer)_close$/.test(token.type)) {
			region = "body";
		} else if (region !== "margin") {
			const text = readText(token).trim();
			if (text) {
				(region === "heading" ? headings : body).push(text);
			}
		}
	}

	return { headings, body: body.join("\n"), hasMedia, hasTitleClass };
}

function speakingSeconds(text: string): number {
	let words = 0;
	for (const { isWordLike } of wordSegmenter.segment(text)) {
		if (isWordLike) {
			words += 1;
		}
	}
	return (words / WORDS_PER_MINUTE) * 60;
}

export function estimateSlides(
	contents: readonly SlideContent[],
	comments: readonly (readonly string[])[],
): SlideEstimate[] {
	return contents.map(({ headings, body, hasMedia, hasTitleClass }, index) => {
		const { demo, speakerNotes } = parseSlidePresenterComments(comments[index] ?? []);
		const notesSeconds = speakingSeconds(speakerNotes.join("\n"));
		const isDemo = demo !== null || demoHeading.test(headings[0] ?? "");
		const isTitle =
			!isDemo && (index === 0 || hasTitleClass || (headings.length > 0 && !body && !hasMedia));
		if (isTitle) {
			return { seconds: Math.max(TITLE_SECONDS, notesSeconds), isTitle };
		}

		// Notes may be a full script or a few keywords, so they can only raise the estimate.
		const slideSeconds = SLIDE_SECONDS + Math.min(speakingSeconds(body), MAX_BODY_SECONDS);
		return {
			seconds: Math.max(slideSeconds, notesSeconds) + (isDemo ? DEMO_SECONDS : 0),
			isTitle,
		};
	});
}

/**
 * Gives each presenter one run of consecutive slides in the given order, as close as possible to
 * their share of the speaking time. Returns null when there are not enough slides.
 */
export function splitSlides(
	slides: readonly SlideEstimate[],
	shares: readonly number[],
): PresenterPart[] | null {
	const count = slides.length;
	if (shares.length === 0 || shares.length > count) {
		return null;
	}

	const elapsed = [0];
	for (const { seconds } of slides) {
		elapsed.push(elapsed.at(-1)! + seconds);
	}
	const totalShares = shares.reduce((sum, share) => sum + share, 0);

	// costs[end] is the lowest cost for the presenters so far to cover the slides before `end`.
	let costs = elapsed.map((_, end) => (end === 0 ? 0 : Infinity));
	const starts: number[][] = [];
	for (const [presenter, share] of shares.entries()) {
		const target = (elapsed[count]! * share) / totalShares;
		const nextCosts = Array<number>(count + 1).fill(Infinity);
		const bestStarts = Array<number>(count + 1).fill(0);
		for (let end = presenter + 1; end <= count; end += 1) {
			for (let start = presenter; start < end; start += 1) {
				const cost =
					costs[start]! +
					(elapsed[end]! - elapsed[start]! - target) ** 2 +
					(slides[start - 1]?.isTitle ? TITLE_HANDOFF_COST : 0);
				if (cost < nextCosts[end]!) {
					nextCosts[end] = cost;
					bestStarts[end] = start;
				}
			}
		}
		costs = nextCosts;
		starts.push(bestStarts);
	}

	const parts: PresenterPart[] = [];
	let end = count;
	for (const bestStarts of starts.reverse()) {
		const start = bestStarts[end]!;
		parts.unshift({ start, end, seconds: elapsed[end]! - elapsed[start]! });
		end = start;
	}
	return parts;
}

export type PresenterCandidate = PresenterUser & { included: boolean };

/** Lists presenters already named in the deck first, in order, then other people in the project. */
export function getPresenterCandidates(
	comments: readonly (readonly string[])[],
	users: readonly PresenterUser[],
): PresenterCandidate[] {
	const named = comments.flatMap((slide) => {
		const name = parseSlidePresenterComments(slide).presenter;
		// Project templates and the editor snippet insert "Name" as a placeholder.
		return name && name !== "Name" ? [name] : [];
	});
	const candidates: PresenterCandidate[] = [];
	for (const [index, name] of [...named, ...users.map((user) => user.name.trim())].entries()) {
		if (name && !hasPresenter(candidates, name)) {
			candidates.push({
				name,
				image: findPresenterImage(name, users),
				included: named.length === 0 || index < named.length,
			});
		}
	}
	return candidates;
}

export function hasPresenter(candidates: readonly { name: string }[], name: string): boolean {
	return candidates.some((candidate) => isSamePresenter(candidate.name, name));
}
