import { Link } from "@tanstack/react-router";
import { ArrowRightIcon, HistoryIcon, PlayIcon, PresentationIcon, StarIcon } from "lucide-react";
import { PresentationCover } from "./presentation-cover";
import { Button } from "./ui/button";
import type { Visit } from "@/lib/library";

export function LibraryFeature({ id, name, visit }: { id: string; name: string; visit?: Visit }) {
	return (
		<section
			aria-label="Featured presentation"
			className="flex items-center justify-between gap-6 rounded-lg border bg-background p-4 shadow-xs sm:p-6"
		>
			<div className="min-w-0 flex-1">
				<div className="flex items-center gap-2 text-xs font-medium text-primary-text">
					{visit ? (
						<>
							<HistoryIcon className="size-3 shrink-0" aria-hidden="true" />
							Continue editing
						</>
					) : (
						<>
							<PresentationIcon className="size-3 shrink-0" aria-hidden="true" />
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
					<Button nativeButton={false} render={<Link to="/presentations/$id" params={{ id }} />}>
						<ArrowRightIcon />
						{visit ? "Resume" : "Open"}
					</Button>
					<Button
						variant="outline"
						aria-label="Present from beginning"
						nativeButton={false}
						render={
							<Link
								to="/presentations/$id"
								params={{ id }}
								search={{ mode: "present", file: visit?.file }}
							/>
						}
					>
						<PlayIcon />
						<span className="hidden sm:inline">Present</span>
					</Button>
				</div>
			</div>
			<div className="w-[34%] max-w-60 shrink-0 overflow-hidden rounded-md shadow-sm ring-1 ring-border">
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
