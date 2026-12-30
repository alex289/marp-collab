import { Link } from "@tanstack/react-router";
import { ArrowRightIcon, HistoryIcon, PlayIcon, PresentationIcon, StarIcon } from "lucide-react";
import { PresentationCover } from "./presentation-cover";
import { Button, buttonVariants } from "./ui/button";
import type { Visit } from "@/lib/library";

export function LibraryFeature({ id, name, visit }: { id: string; name: string; visit?: Visit }) {
	return (
		<section
			aria-label="Featured presentation"
			className="relative isolate flex items-center justify-between gap-6 overflow-hidden rounded-lg border border-primary/15 bg-linear-to-r from-sky-50/60 to-sky-100 p-4 shadow-xs sm:p-6 dark:from-sky-950/30 dark:to-sky-900/50"
		>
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
			<div className="min-w-0 flex-1">
				<div className="flex items-center gap-2 text-xs font-medium text-primary-text">
					{visit ? (
						<>
							<HistoryIcon className="size-3.5 shrink-0" aria-hidden="true" />
							Continue editing
						</>
					) : (
						<>
							<PresentationIcon className="size-3.5 shrink-0" aria-hidden="true" />
							Featured presentation
						</>
					)}
				</div>
				<h2 className="mt-1 truncate text-lg leading-7 font-semibold tracking-[-0.01em] sm:text-xl">
					{name}
				</h2>
				{visit && (
					<p className="mt-1 truncate text-xs text-muted-foreground tabular-nums sm:text-sm">
						Slide {visit.slide} of {visit.total}
						<span className="hidden sm:inline"> · {visit.file}</span>
					</p>
				)}
				<div className="mt-4 flex flex-wrap items-center gap-2">
					<Link to="/presentations/$id" params={{ id }} className={buttonVariants()}>
						<ArrowRightIcon />
						{visit ? "Resume" : "Open"}
					</Link>
					<Link
						to="/presentations/$id"
						params={{ id }}
						search={{ mode: "present", file: visit?.file }}
						aria-label="Present from beginning"
						className={buttonVariants({ variant: "outline" })}
					>
						<PlayIcon />
						<span className="hidden sm:inline">Present</span>
					</Link>
				</div>
			</div>
			<div className="relative isolate w-[34%] max-w-60 shrink-0 rounded-md shadow-md before:absolute before:inset-0 before:-z-10 before:translate-x-[4%] before:rotate-6 before:rounded-md before:bg-sky-700/15 after:absolute after:inset-0 after:-z-10 after:translate-x-[2%] after:rotate-3 after:rounded-md after:bg-white/85">
				<PresentationCover key={id} projectId={id} name={name} />
			</div>
		</section>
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
			size="icon-sm"
			aria-label={`Star ${name}`}
			title={starred ? "Remove from starred" : "Add to starred"}
			aria-pressed={starred}
			className="text-muted-foreground hover:text-foreground aria-pressed:text-primary-text"
			onClick={onToggle}
		>
			<StarIcon className={starred ? "fill-current" : undefined} />
		</Button>
	);
}
