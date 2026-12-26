import { foldService } from "@codemirror/language";
import type { Extension, Text } from "@codemirror/state";
import { findDividerPosition, scanDocDeck } from "./deck-scan-cache.ts";

export function getSlideFoldRange(
	doc: Text,
	lineStart: number,
): { from: number; to: number } | null {
	const line = doc.lineAt(lineStart);
	if (line.text.trim().length < 3 || !/^\s*-{3,}\s*$/.test(line.text)) {
		return null;
	}

	const scan = scanDocDeck(doc);
	const dividerIndex = findDividerPosition(scan.dividerLineIndices, line.number - 1);
	if (dividerIndex === -1) {
		return null;
	}

	const nextDividerLineIndex = scan.dividerLineIndices[dividerIndex + 1];
	let endLineNumber = nextDividerLineIndex !== undefined ? nextDividerLineIndex : doc.lines;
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
