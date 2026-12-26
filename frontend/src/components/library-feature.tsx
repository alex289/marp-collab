import { Link } from "@tanstack/react-router";
import { ArrowRight, History, Play, Presentation, Star } from "lucide-react";
import { PresentationCover } from "./presentation-cover";
import { Button } from "./ui/button";
import type { Visit } from "@/lib/library";

export function LibraryFeature({ id, name, visit }: { id: string; name: string; visit?: Visit }) {
	return (
		<section
			aria-label="Featured presentation"
			className="relative isolate flex items-center justify-between gap-4 overflow-hidden rounded-xl border border-primary/10 bg-linear-to-r from-sky-50/60 to-sky-100 px-5 py-4 sm:pr-7 sm:pl-6 dark:from-sky-950/30 dark:to-sky-900/50"
		>
			<ContourLines />
			<div className="min-w-0">
				<div className="flex items-center gap-1.5 text-xs font-medium text-primary dark:text-sky-300">
					{visit ? (
						<>
							<History className="size-3.5" />
							Continue editing
						</>
					) : (
						<>
							<Presentation className="size-3.5" />
							Featured presentation
						</>
					)}
				</div>
				<h2 className="mt-1 truncate text-lg font-semibold tracking-tight sm:text-xl">{name}</h2>
				{visit && (
					<p className="mt-0.5 truncate text-xs text-muted-foreground sm:text-sm">
						Slide {visit.slide} of {visit.total}{" "}
						<span className="hidden sm:inline"> · {visit.file}</span>
					</p>
				)}
				<div className="mt-3 flex items-center gap-3 text-sm font-medium">
					<Link
						to="/presentations/$id"
						params={{ id }}
						className="flex items-center gap-1.5 rounded-md bg-foreground px-3 py-1.5 text-background hover:bg-foreground/85"
					>
						<ArrowRight className="size-4" />
						{visit ? "Resume" : "Open"}
					</Link>
					<Link
						to="/presentations/$id"
						params={{ id }}
						search={{ mode: "present", file: visit?.file }}
						className="flex items-center gap-1.5 rounded-md hover:underline"
						aria-label="Present from beginning"
					>
						<Play className="size-4" />
						<span className="hidden sm:inline">Present</span>
					</Link>
				</div>
			</div>
			<div className="relative isolate w-[32%] max-w-56 shrink-0 rounded-md shadow-md before:absolute before:inset-0 before:-z-10 before:translate-x-[4%] before:rotate-6 before:rounded-md before:bg-sky-700/15 after:absolute after:inset-0 after:-z-10 after:translate-x-[2%] after:rotate-3 after:rounded-md after:bg-white/85 sm:w-[34%]">
				<PresentationCover key={id} projectId={id} name={name} />
			</div>
		</section>
	);
}

/** Background decoration for a `relative isolate overflow-hidden` container. */
export function ContourLines() {
	return (
		<svg
			className="absolute inset-y-0 right-0 -z-10 h-full w-2/3 text-primary/15 dark:text-sky-300/15"
			viewBox="0 0 600 220"
			fill="none"
			stroke="currentColor"
			preserveAspectRatio="none"
			aria-hidden="true"
		>
			{Array.from({ length: 26 }, (_, i) => (
				<path
					key={i}
					d={`M${i * 14 - 60} 240C${i * 7 + 125} 140 ${i * 12 + 200} 300 ${i * 11 + 254} 130S${i * 10 + 370} ${i * 3 - 85} 700 ${i * 9 - 50}`}
				/>
			))}
		</svg>
	);
}

export function StarButton({
	name,
	starred,
	onToggle,
}: {
	name: string;
	starred: boolean;
	onToggle: () => void;
}) {
	return (
		<Button
			variant="ghost"
			size="icon-lg"
			aria-label={`Star ${name}`}
			title={starred ? "Remove from starred" : "Add to starred"}
			aria-pressed={starred}
			className="text-muted-foreground aria-pressed:text-primary dark:aria-pressed:text-sky-300"
			onClick={onToggle}
		>
			<Star className={starred ? "fill-current" : undefined} />
		</Button>
	);
}
