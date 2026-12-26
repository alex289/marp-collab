import { StateEffect, StateField, type EditorState } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView } from "@codemirror/view";

export const setSlideStarts = StateEffect.define<readonly number[]>();

export const slideDividers = StateField.define<DecorationSet>({
	create: () => Decoration.none,
	update(value, transaction) {
		for (const effect of transaction.effects) {
			if (effect.is(setSlideStarts)) {
				const doc = transaction.newDoc;
				return Decoration.set(
					effect.value.flatMap((start, index) => {
						if (index === 0 || start >= doc.lines) {
							return [];
						}
						const line = doc.line(start + 1);
						if (!/^\s*-{3,}\s*$/.test(line.text)) {
							return [];
						}
						return [
							Decoration.line({
								attributes: { "data-slide": `Slide ${index + 1}` },
								class: "cm-slide-divider",
							}).range(line.from),
						];
					}),
				);
			}
		}
		return transaction.docChanged ? value.map(transaction.changes) : value;
	},
	provide: (field) => EditorView.decorations.from(field),
});

export function slideDividersMatch(state: EditorState, slideStarts: readonly number[]): boolean {
	const doc = state.doc;
	const expected: Array<{ from: number; label: string }> = [];
	for (let index = 1; index < slideStarts.length; index += 1) {
		const start = slideStarts[index]!;
		if (start >= doc.lines) {
			continue;
		}
		const line = doc.line(start + 1);
		if (/^\s*-{3,}\s*$/.test(line.text)) {
			expected.push({ from: line.from, label: `Slide ${index + 1}` });
		}
	}
	const current = state.field(slideDividers);
	if (current.size !== expected.length) {
		return false;
	}
	const cursor = current.iter();
	for (let i = 0; i < expected.length; i += 1) {
		const entry = expected[i]!;
		const attrs = cursor.value?.spec?.attributes as Record<string, string> | undefined;
		if (!cursor.value || cursor.from !== entry.from || attrs?.["data-slide"] !== entry.label) {
			return false;
		}
		cursor.next();
	}
	return !cursor.value;
}
