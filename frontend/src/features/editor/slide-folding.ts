import { foldService } from "@codemirror/language";
import type { Extension, Text } from "@codemirror/state";
import { scanDeck } from "../../lib/slide-count.ts";

export function getSlideFoldRange(
	doc: Text,
	lineStart: number,
): { from: number; to: number } | null {
	const line = doc.lineAt(lineStart);
	if (line.text.trim().length < 3 || !/^\s*-{3,}\s*$/.test(line.text)) {
		return null;
	}

	const scan = scanDeck(doc.toString());
	const dividerIndex = scan.dividers.findIndex((divider) => divider.lineIndex === line.number - 1);
	if (dividerIndex === -1) {
		return null;
	}

	const nextDivider = scan.dividers[dividerIndex + 1];
	let endLineNumber = nextDivider ? nextDivider.lineIndex : doc.lines;
	while (endLineNumber > line.number && doc.line(endLineNumber).text.trim() === "") {
		endLineNumber -= 1;
	}

	if (endLineNumber <= line.number) {
		return null;
	}

	return {
		from: line.to,
		to: doc.line(endLineNumber).to,
	};
}

export function slideFoldingExtension(): Extension {
	return foldService.of((state, lineStart) => getSlideFoldRange(state.doc, lineStart));
}
