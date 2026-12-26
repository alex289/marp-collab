import { useEffect, useMemo, useRef, useState } from "react";
import { hasMarkdownIncludes, resolveMarkdownIncludes } from "@/lib/markdown-include";

function sameLines(a: readonly number[], b: readonly number[]): boolean {
	if (a.length !== b.length) {
		return false;
	}
	for (let i = 0; i < a.length; i += 1) {
		if (a[i] !== b[i]) {
			return false;
		}
	}
	return true;
}

/** Refresh included documents even when the main deck has not changed. */
export function useIncludedMarkdown(markdown: string, projectId: string, fileId: string | null) {
	const [resolved, setResolved] = useState<{
		projectId: string;
		fileId: string | null;
		sourceMarkdown: string;
		result: string;
		sourceLines: number[];
	} | null>(null);
	const hasIncludes = useMemo(() => hasMarkdownIncludes(markdown), [markdown]);
	const lastTargetRef = useRef<string | null>(null);

	useEffect(() => {
		if (!hasIncludes) {
			return;
		}
		const targetKey = `${projectId}/${fileId ?? ""}`;
		const isNewTarget = lastTargetRef.current !== targetKey;
		lastTargetRef.current = targetKey;

		const controller = new AbortController();
		let pollTimer: ReturnType<typeof setTimeout> | undefined;

		function schedulePoll() {
			clearTimeout(pollTimer);
			if (controller.signal.aborted || document.hidden) {
				return;
			}
			pollTimer = setTimeout(() => void refresh(), 3000);
		}

		async function refresh() {
			try {
				let sourceLines: number[] = [];
				const result = await resolveMarkdownIncludes(
					markdown,
					projectId,
					fileId,
					controller.signal,
					(lines) => {
						sourceLines = lines;
					},
				);
				if (!controller.signal.aborted) {
					setResolved((current) => {
						if (
							current &&
							current.projectId === projectId &&
							current.fileId === fileId &&
							current.sourceMarkdown === markdown &&
							current.result === result &&
							sameLines(current.sourceLines, sourceLines)
						) {
							return current;
						}
						return { projectId, fileId, sourceMarkdown: markdown, result, sourceLines };
					});
				}
			} catch {
				if (!controller.signal.aborted) {
					// Keep the last expansion on a failed refresh so the deck retains its current slide.
					setResolved((current) =>
						current?.projectId === projectId && current.fileId === fileId
							? current
							: {
									projectId,
									fileId,
									sourceMarkdown: markdown,
									sourceLines: [],
									result: `${markdown}\n\n> **Include error:** Could not load included Markdown. Retrying…`,
								},
					);
				}
			} finally {
				schedulePoll();
			}
		}

		const onVisibilityChange = () => {
			if (document.hidden) {
				clearTimeout(pollTimer);
			} else if (!controller.signal.aborted) {
				void refresh();
			}
		};
		document.addEventListener("visibilitychange", onVisibilityChange);

		// Resolve immediately on initial file load; debounce rapid typing to coalesce fetches.
		if (isNewTarget) {
			void refresh();
		} else {
			pollTimer = setTimeout(() => void refresh(), 120);
		}

		return () => {
			document.removeEventListener("visibilitychange", onVisibilityChange);
			controller.abort();
			clearTimeout(pollTimer);
		};
	}, [hasIncludes, markdown, projectId, fileId]);

	// Keep the last expansion while typing; never reuse another file or project.
	return hasIncludes && resolved?.projectId === projectId && resolved.fileId === fileId
		? {
				markdown: resolved.result,
				sourceLines: resolved.sourceLines,
				sourceLinesInSync: resolved.sourceMarkdown === markdown,
			}
		: { markdown, sourceLines: [], sourceLinesInSync: !hasIncludes };
}
