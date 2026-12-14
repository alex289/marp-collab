import { API_URL } from "@/lib/config";
import { Presentation } from "lucide-react";
import { useEffect, useRef, useState } from "react";

// A single tab should request at most one new thumbnail at a time.
let pending = Promise.resolve();

export function PresentationCover({ projectId }: { projectId: string }) {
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
			className="-mt-4 grid aspect-video place-items-center overflow-hidden border-b bg-muted text-muted-foreground"
		>
			{src ? (
				<img src={src} alt="" draggable={false} className="size-full object-contain" />
			) : (
				<Presentation className="size-8" />
			)}
		</div>
	);
}
