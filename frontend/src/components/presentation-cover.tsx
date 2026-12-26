import { cn } from "@/lib/utils";
import { API_URL } from "@/lib/config";
import { useEffect, useRef, useState } from "react";

const covers = [
	[
		"from-blue-950 to-indigo-900 text-indigo-50",
		"rounded-full border-indigo-300/30 ring-indigo-200/20",
	],
	[
		"from-orange-200 to-orange-300 text-orange-950",
		"rotate-30 rounded-[15%] border-orange-700/25 ring-orange-800/20",
	],
	[
		"from-lime-100 to-emerald-100 text-emerald-950",
		"rounded-t-full -rotate-30 border-emerald-800/20 ring-emerald-600/15",
	],
	["from-sky-100 to-indigo-100 text-slate-800", "rounded-full border-sky-700/15 ring-sky-600/10"],
	[
		"from-purple-100 to-violet-200 text-violet-950",
		"rotate-45 border-violet-700/20 ring-violet-600/15",
	],
];

// A single tab should request at most one new thumbnail at a time.
let pending = Promise.resolve();

export function PresentationCover({
	projectId,
	name,
	className,
}: {
	projectId: string;
	name: string;
	className?: string;
}) {
	const [paper, motif] = covers[projectId.charCodeAt(0) % covers.length];
	const ref = useRef<HTMLDivElement>(null);
	const [src, setSrc] = useState<string>();
	useEffect(() => {
		const target = ref.current;
		if (!target) {
			return;
		}
		const controller = new AbortController();
		let retry: number | undefined;
		let retried = false;
		let visible = false;
		let queued = false;
		let url: string | undefined;
		async function load(previous: Promise<void>) {
			await previous;
			try {
				if (!visible || controller.signal.aborted) {
					queued = false;
					return;
				}
				const response = await fetch(`${API_URL}/projects/${encodeURIComponent(projectId)}/cover`, {
					signal: AbortSignal.any([controller.signal, AbortSignal.timeout(35_000)]),
				});
				if (response.status === 429 && !retried && !controller.signal.aborted) {
					retried = true;
					retry = window.setTimeout(() => {
						pending = load(pending);
					}, 1500);
					return;
				}
				if (response.status !== 200) {
					return;
				}
				const blob = await response.blob();
				if (controller.signal.aborted) {
					return;
				}
				url = URL.createObjectURL(blob);
				setSrc(url);
			} catch {
				// Ignore network errors so the next card can load.
			}
		}
		const observer = new IntersectionObserver(([entry]) => {
			visible = entry.isIntersecting;
			if (!visible || queued) {
				return;
			}
			queued = true;
			pending = load(pending);
		});
		observer.observe(target);
		return () => {
			visible = false;
			controller.abort();
			window.clearTimeout(retry);
			observer.disconnect();
			if (url) {
				URL.revokeObjectURL(url);
			}
		};
	}, [projectId]);
	return (
		<div
			ref={ref}
			aria-hidden="true"
			className={cn(
				"@container grid aspect-video place-items-center overflow-hidden rounded-[inherit] bg-muted",
				className,
			)}
		>
			{src ? (
				<img src={src} alt="" draggable={false} className="size-full object-contain" />
			) : (
				<div
					className={cn(
						"relative flex size-full items-center overflow-hidden bg-linear-to-br px-[8%]",
						paper,
					)}
				>
					<div
						className={cn(
							"absolute -right-[17%] -bottom-[65%] aspect-square w-[75%] border-[6cqw] ring-[5cqw]",
							motif,
						)}
					/>
					<span
						data-title={name}
						className="before:content-[attr(data-title)] relative line-clamp-3 text-[7cqw] leading-tight font-semibold tracking-tight wrap-anywhere"
					/>
				</div>
			)}
		</div>
	);
}
