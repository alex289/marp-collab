import { closesFence, getFence, type Fence } from "./slide-count.ts";

export type OutlineItem = {
	level: number;
	text: string;
	line: number;
};

export function parseMarkdownOutline(markdown: string): OutlineItem[] {
	const outline: OutlineItem[] = [];
	const lines = markdown.split(/\r\n|\n|\r/);
	let fence: Fence | null = null;

	for (let index = 0; index < lines.length; index += 1) {
		const line = lines[index];

		if (fence) {
			if (closesFence(line, fence)) {
				fence = null;
			}

			continue;
		}

		const nextFence = getFence(line);

		if (nextFence) {
			fence = nextFence;
			continue;
		}

		// CommonMark allows ATX headings to be indented up to three spaces;
		// four leading spaces would make the line an indented code block.
		const heading = line.match(/^\s{0,3}(#{1,6})\s+(.*)$/);

		if (!heading) {
			continue;
		}

		const text = heading[2].replace(/[ \t]+#+[ \t]*$/, "").trim();

		outline.push({
			level: heading[1].length,
			text,
			line: index + 1,
		});
	}

	return outline;
}
