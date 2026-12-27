import { computeMinimalSplice, type TextSplice } from "../../../shared/collaboration.ts";
import {
	closesFence,
	getFence,
	splitSourceLines,
	type DeckDivider,
	type Fence,
} from "./slide-count.ts";

/** Each pair of adjacent slide bodies shares a divider that stays in place during reorders. */
export type DeckBlocks = {
	/** YAML front matter, leading deck-wide directives, and their surrounding whitespace. */
	frontMatter: string;
	/** Slide bodies in document order. Always holds at least one entry. */
	blocks: string[];
	/** Includes the blank lines below each divider so reordering preserves spacing. */
	separators: string[];
};

export type SlideSection = { name: string | null; start: number; end: number };
export type SlideSource = { startLines: number[]; frontMatterEnd: number };
export type SlideEdit = {
	markdown: string;
	index: number;
	slideCount: number;
	/** For each new slide, the slide it was before the edit, or null when it moved or is new. */
	origins: Array<number | null>;
	splices: TextSplice[];
};

export type SlideAction =
	| { type: "add" | "duplicate"; index: number }
	| { type: "delete"; indices: number[] }
	| { type: "move"; indices: number[]; slot: number }
	| { type: "name-section"; index: number; name: string }
	/** Both lists have an entry per slide. `current` holds the presenters Marp reports. */
	| {
			type: "assign-presenters";
			index: number;
			current: Array<string | null>;
			presenters: string[];
	  }
	| { type: "remove-section" | "move-section-up" | "move-section-down"; index: number };

function skipBlankLines(markdown: string, offset: number): number {
	const blankLines = /(?:[ \t]*(?:\r\n|\n|\r))*/y;
	blankLines.lastIndex = offset;

	return offset + (blankLines.exec(markdown)?.[0].length ?? 0);
}

const eolPattern = /\r\n|\n|\r/;
const sourceEol = (source: string) => eolPattern.exec(source)?.[0] ?? "\n";
const explicitDivider = /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const leadingComment = /<!--([\s\S]*?)-->[ \t]*(?:\r\n|\n|\r|$)/y;
const globalDirective =
	/^(?:marp|theme|size|style|lang|math|headingDivider|tailwind|title|description|author|keywords|url|image|html):/;
const stickyDirective =
	/^(?:backgroundColor|backgroundImage|backgroundPosition|backgroundRepeat|backgroundSize|class|color|footer|header|paginate):/;

function splitBlocks(markdown: string, contentOffset: number, dividers: DeckDivider[]): DeckBlocks {
	const blocks: string[] = [];
	const separators: string[] = [];
	let start = skipBlankLines(markdown, contentOffset);

	// A spot directive applies to its own slide, so leave its comment with the slide.
	while (start < (dividers[0]?.start ?? markdown.length)) {
		leadingComment.lastIndex = start;
		const match = leadingComment.exec(markdown);
		if (!match) {
			break;
		}
		const lines = match[1].split(eolPattern).filter((line) => line.trim());
		const indent = lines[0]?.match(/^[ \t]*/)?.[0].length ?? 0;
		const keys = lines
			.filter((line) => line.length - line.trimStart().length <= indent)
			.map((line) => line.trimStart().match(/^[\w-]+:/)?.[0] ?? "");
		if (
			!keys.some((key) => globalDirective.test(key)) ||
			!keys.every((key) => globalDirective.test(key) || stickyDirective.test(key))
		) {
			break;
		}
		start = skipBlankLines(markdown, leadingComment.lastIndex);
	}
	let cursor = start;

	for (const divider of dividers) {
		blocks.push(markdown.slice(cursor, divider.start));
		cursor = skipBlankLines(markdown, divider.end);
		separators.push(markdown.slice(divider.start, cursor));
	}

	blocks.push(markdown.slice(cursor));

	return { frontMatter: markdown.slice(0, start), blocks, separators };
}

/**
 * Use Marp's rendered boundaries to skip apparent dividers in code, headings or comments.
 * The overview cannot edit implicit heading breaks because there is no divider to move.
 */
export function getEditableSlideDeck(
	markdown: string,
	{ startLines, frontMatterEnd }: SlideSource,
): DeckBlocks | null {
	if (startLines.length === 0) {
		return null;
	}

	const lines = splitSourceLines(markdown);
	const contentOffset = lines[frontMatterEnd]?.start ?? markdown.length;
	const dividers: DeckDivider[] = [];
	for (const lineIndex of startLines.slice(1)) {
		const line = lines[lineIndex];
		if (!line || line.start < contentOffset || !explicitDivider.test(line.text)) {
			return null;
		}
		dividers.push({ lineIndex, start: line.start, end: line.end });
	}
	return splitBlocks(markdown, contentOffset, dividers);
}

export function getSlideNavigationLines(markdown: string, source: SlideSource): number[] {
	const lines = splitSourceLines(markdown);
	return source.startLines.map((line, index) =>
		Math.min(
			lines.length,
			index === 0
				? source.frontMatterEnd + 1
				: line + (explicitDivider.test(lines[line]?.text ?? "") ? 2 : 1),
		),
	);
}

/** Leave a blank line before a divider so Markdown cannot parse it as a setext underline. */
function ensureBlankLineEnding(block: string): string {
	if (block.length === 0 || /(?:\r\n|\n|\r)[ \t]*(?:\r\n|\n|\r)[ \t]*$/.test(block)) {
		return block;
	}

	const eol = sourceEol(block);

	return /(?:\r\n|\n|\r)[ \t]*$/.test(block) ? block + eol : block + eol + eol;
}

function assembleDeck({ frontMatter, blocks, separators }: DeckBlocks, normalize: boolean) {
	const eol = sourceEol(frontMatter || separators[0] || blocks[0] || "");
	// An empty opening slide must not turn its divider into a YAML opener.
	const emptyOpeningSlide = !frontMatter && blocks[0] === "" && separators[0]?.trim() === "---";
	let markdown = frontMatter;
	if (normalize) {
		if (frontMatter && !eolPattern.test(frontMatter.at(-1) ?? "") && (blocks[0] || separators[0])) {
			markdown += eol + eol;
		} else if (emptyOpeningSlide) {
			markdown = eol;
		}
	}

	const starts = blocks.map((block, index) => {
		const start = markdown.length;
		const separator = separators[index];
		if (separator === undefined || !normalize) {
			markdown += block + (separator ?? "");
		} else {
			const endsDeck = index === blocks.length - 2 && blocks[index + 1] === "";
			const afterSeparator = endsDeck || eolPattern.test(separator) ? "" : eol;
			markdown += ensureBlankLineEnding(block) + separator + afterSeparator;
		}
		return start;
	});
	return { markdown, starts };
}

/**
 * Keep the Yjs identities of stationary slides, even when an edit touches both
 * sides of one. The splices use original offsets and apply in reverse order.
 */
function computeSlideSplices(current: DeckBlocks, next: DeckBlocks, origins: Array<number | null>) {
	const before = assembleDeck(current, false);
	const after = assembleDeck(next, true);
	const splices: TextSplice[] = [];
	let beforeStart = 0;
	let afterStart = 0;

	function compareUntil(beforeEnd: number, afterEnd: number) {
		const splice = computeMinimalSplice(
			before.markdown.slice(beforeStart, beforeEnd),
			after.markdown.slice(afterStart, afterEnd),
		);
		if (splice) {
			splices.push({ ...splice, index: beforeStart + splice.index });
		}
		beforeStart = beforeEnd;
		afterStart = afterEnd;
	}

	for (const [index, origin] of origins.entries()) {
		if (origin === null || !current.blocks[origin]) {
			continue;
		}
		compareUntil(before.starts[origin], after.starts[index]);
		compareUntil(
			before.starts[origin] + current.blocks[origin].length,
			after.starts[index] + next.blocks[index].length,
		);
	}
	compareUntil(before.markdown.length, after.markdown.length);
	return { markdown: after.markdown, splices };
}

const sectionMarkerStart = /^<!--[ \t]*section[ \t]*:/i;

/** The end is parsed by hand: a lazy name before optional whitespace backtracks quadratically. */
function readSectionMarker(block: string) {
	const start = sectionMarkerStart.exec(block)?.[0].length;
	if (!start) {
		return null;
	}
	const lineEnd = block.search(/[\r\n]/);
	const line = lineEnd === -1 ? block : block.slice(0, lineEnd);
	const marker = line.trimEnd();
	if (!marker.endsWith("-->") || marker.length - 3 < start) {
		return null;
	}

	// An empty marker starts no section but is still replaced when naming one.
	return { name: marker.slice(start, -3).trim(), end: skipBlankLines(block, line.length) };
}

/** Text can't end the comment that holds it. */
const toCommentText = (text: string) => text.trim().replace(/-{2,}>/g, "->");

const presenterMarkerStart = /^ {0,3}<!--+[ \t]*presenter[ \t]*:[ \t]*/i;

/** Renames the marker of the current presenter, or adds one that takes precedence over others. */
function assignPresenter(block: string, current: string | null, presenter: string, eol: string) {
	if (current === presenter) {
		return block;
	}

	let fence: Fence | null = null;
	for (const line of current === null ? [] : splitSourceLines(block)) {
		if (fence) {
			if (closesFence(line.text, fence)) {
				fence = null;
			}
			continue;
		}
		fence = getFence(line.text);
		const opening = presenterMarkerStart.exec(line.text)?.[0];
		const nameEnd = (opening?.length ?? 0) + (current?.length ?? 0);
		if (
			opening &&
			line.text.slice(opening.length, nameEnd) === current &&
			/^[ \t]*--+>[ \t]*$/.test(line.text.slice(nameEnd))
		) {
			return (
				block.slice(0, line.start + opening.length) + presenter + block.slice(line.start + nameEnd)
			);
		}
	}

	const sectionEnd = readSectionMarker(block)?.end ?? 0;
	const section = block.slice(0, sectionEnd);
	const gap = section && !eolPattern.test(section) ? eol + eol : "";
	return `${section}${gap}<!-- presenter: ${presenter} -->${eol}${eol}${block.slice(sectionEnd)}`;
}

export function getSlideSections({ blocks }: DeckBlocks): SlideSection[] {
	const sections: SlideSection[] = [];
	let section: SlideSection = { name: null, start: 0, end: blocks.length };
	for (const [index, block] of blocks.entries()) {
		const marker = readSectionMarker(block);
		if (!marker?.name) {
			continue;
		}
		if (index > section.start) {
			sections.push({ ...section, end: index });
		}
		section = { name: marker.name, start: index, end: blocks.length };
	}
	sections.push(section);
	return sections;
}

/** The presenter hides these section markers only when the deck can be split reliably. */
export function getSectionMarkerSlides(markdown: string, source: SlideSource): Set<number> {
	const deck = getEditableSlideDeck(markdown, source);
	return new Set(
		deck?.blocks.flatMap((block, index) => (readSectionMarker(block) ? [index] : [])) ?? [],
	);
}

/** A slot is before the slide at that index, or after the deck at slideCount. */
export function getSlideMoveTarget(
	slideCount: number,
	indices: number[],
	slot: number,
): number | null {
	if (!Number.isInteger(slot) || indices.length === 0 || slot < 0 || slot > slideCount) {
		return null;
	}
	const target = slot - indices.filter((index) => index < slot).length;
	return indices.every((index, position) => index === target + position) ? null : target;
}

export function editSlideDeck(deck: DeckBlocks, action: SlideAction): SlideEdit | null {
	const { frontMatter, blocks, separators } = deck;
	const count = blocks.length;
	const eol = sourceEol(frontMatter + (blocks[0] ?? "") + (separators[0] ?? ""));
	const withoutMarker = (body: string) => body.slice(readSectionMarker(body)?.end ?? 0);
	const withMarker = (body: string, name: string) => `<!-- section: ${name} -->${eol}${eol}${body}`;
	const sections = getSlideSections(deck);
	const origins = blocks.map((_, index): number | null => index);

	function result(
		bodies: string[],
		index: number,
		dividers = separators,
		stationary = origins,
	): SlideEdit {
		return {
			...computeSlideSplices(
				deck,
				{ frontMatter, blocks: bodies, separators: dividers },
				stationary,
			),
			index,
			slideCount: bodies.length,
			origins: stationary,
		};
	}

	if ("indices" in action) {
		const selected = new Set(action.indices);
		const rows = sections.flatMap((section) =>
			blocks.slice(section.start, section.end).map((block, offset) => ({
				body: offset === 0 && section.name ? withoutMarker(block) : block,
				index: section.start + offset,
				section,
			})),
		);
		const moving = rows.filter((row) => selected.has(row.index));
		if (!moving.length || moving.length !== selected.size) {
			return null;
		}
		const remaining = rows.filter((row) => !selected.has(row.index));
		const assemble = () =>
			remaining.map((row, position) =>
				row.section.name && row.section !== remaining[position - 1]?.section
					? blocks[row.section.start].slice(
							0,
							readSectionMarker(blocks[row.section.start])?.end ?? 0,
						) + row.body
					: row.body,
			);

		if (action.type === "delete") {
			if (!remaining.length) {
				return result([""], 0, [], [null]);
			}
			return result(
				assemble(),
				Math.min(moving[0].index, remaining.length - 1),
				remaining.slice(1).map(({ index }) => separators[index - 1]),
				remaining.map(({ index }) => index),
			);
		}
		const target = getSlideMoveTarget(
			count,
			moving.map(({ index }) => index),
			action.slot,
		);
		if (target === null) {
			return null;
		}

		// Moved slides join the section of the neighbour they pass, so a slide
		// reaches the end of its section before it crosses into the next one.
		const neighbor = target > moving[0].index ? remaining[target - 1] : remaining[target];
		const destination = (neighbor ?? remaining.at(-1))?.section;
		if (!destination) {
			return null;
		}
		remaining.splice(target, 0, ...moving.map((row) => ({ ...row, section: destination })));
		return result(
			assemble(),
			target,
			separators,
			remaining.map(({ index }) => (selected.has(index) ? null : index)),
		);
	}

	const { index } = action;
	const block = blocks[index];
	if (block === undefined) {
		return null;
	}
	const next = [...blocks];

	switch (action.type) {
		case "add":
		case "duplicate": {
			const body = action.type === "add" ? `# New slide${eol}` : withoutMarker(block);
			if (action.type === "add" && count === 1 && !withoutMarker(block).trim()) {
				next[0] = block.slice(0, readSectionMarker(block)?.end ?? 0) + body;
				return result(next, 0);
			}
			next.splice(index + 1, 0, body);
			origins.splice(index + 1, 0, null);
			const dividers = [...separators];
			dividers.splice(index, 0, `---${eol}${eol}`);
			return result(next, index + 1, dividers);
		}
		case "name-section": {
			const name = toCommentText(action.name);
			if (!name || /[\r\n]/.test(name)) {
				return null;
			}
			if (readSectionMarker(block)?.name === name) {
				return null;
			}
			next[index] = withMarker(withoutMarker(block), name);
			return result(next, index);
		}
		case "assign-presenters": {
			const presenters = action.presenters.map(toCommentText);
			if (presenters.length !== count || presenters.some((name) => !name || /[\r\n]/.test(name))) {
				return null;
			}
			return result(
				blocks.map((body, slide) =>
					assignPresenter(body, action.current[slide] ?? null, presenters[slide], eol),
				),
				index,
			);
		}
		case "remove-section":
			if (!readSectionMarker(block)) {
				return null;
			}
			next[index] = withoutMarker(block);
			return result(next, index);
		case "move-section-up":
		case "move-section-down": {
			const position = sections.findIndex((section) => section.start === index && section.name);
			const direction = action.type === "move-section-up" ? -1 : 1;
			const neighbor = sections[position + direction];
			if (position < 0 || !neighbor?.name) {
				return null;
			}

			const first = sections[Math.min(position, position + direction)];
			const second = sections[Math.max(position, position + direction)];
			const swapped = [
				...blocks.slice(second.start, second.end),
				...blocks.slice(first.start, first.end),
			];
			next.splice(first.start, swapped.length, ...swapped);
			const newIndex = direction < 0 ? first.start : first.start + second.end - second.start;
			const movedCount = sections[position].end - sections[position].start;
			origins.splice(index, movedCount);
			origins.splice(newIndex, 0, ...Array<number | null>(movedCount).fill(null));
			return result(next, newIndex);
		}
	}
}
