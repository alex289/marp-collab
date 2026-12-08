import { useEffect, useState } from "react";
import { hasMarkdownIncludes, resolveMarkdownIncludes } from "@/lib/markdown-include";

/** Refresh included documents even when the main deck has not changed. */
export function useIncludedMarkdown(markdown: string, projectId: string, fileId: string | null) {
	const [resolved, setResolved] = useState<{
		projectId: string;
		fileId: string | null;
		sourceMarkdown: string;
		result: string;
		sourceLines: number[];
	} | null>(null);
	useEffect(() => {
		if (!hasMarkdownIncludes(markdown)) {
			return;
		}
		const controller = new AbortController();
		let timer: ReturnType<typeof setTimeout>;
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
					setResolved({ projectId, fileId, sourceMarkdown: markdown, result, sourceLines });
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
									result: `${markdown}\n\n> ⚠️ **Include error:** Could not load included Markdown. Retrying…`,
								},
					);
				}
			} finally {
				if (!controller.signal.aborted) {
					timer = setTimeout(() => void refresh(), 3000);
				}
			}
		}
		void refresh();
		return () => {
			controller.abort();
			clearTimeout(timer);
		};
	}, [markdown, projectId, fileId]);
	// Keep the last expansion while typing; never reuse another file or project.
	const hasIncludes = hasMarkdownIncludes(markdown);
	return hasIncludes && resolved?.projectId === projectId && resolved.fileId === fileId
		? {
				markdown: resolved.result,
				sourceLines: resolved.sourceLines,
				sourceLinesInSync: resolved.sourceMarkdown === markdown,
			}
		: { markdown, sourceLines: [], sourceLinesInSync: !hasIncludes };
}
