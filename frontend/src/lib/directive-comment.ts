export type DirectiveComment = {
	/** Offsets are relative to the line. */
	from: number;
	to: number;
	underscore: string;
	/** `@include` or a directive name without its `_` prefix. */
	key: string;
	keyFrom: number;
	value: string;
	valueFrom: number;
};

const commentHead = /^(\s*)(<!--\s*)(?:(@include)|(_?)([a-zA-Z][\w-]*)\s*):\s*/;

/**
 * Reads a line that holds only `<!-- key: value -->`. The end is parsed by hand: a regex with a
 * lazy value before optional whitespace backtracks quadratically on long lines.
 */
export function parseDirectiveComment(line: string): DirectiveComment | null {
	const head = commentHead.exec(line);
	if (!head) {
		return null;
	}
	const [prefix, indent, open, include, underscore = "", name] = head;
	const comment = line.trimEnd();
	if (!comment.endsWith("-->") || comment.length - 3 < prefix.length) {
		return null;
	}
	return {
		from: indent.length,
		to: comment.length,
		underscore,
		key: include ?? name,
		keyFrom: indent.length + open.length + underscore.length,
		value: comment.slice(prefix.length, -3).trimEnd(),
		valueFrom: prefix.length,
	};
}
