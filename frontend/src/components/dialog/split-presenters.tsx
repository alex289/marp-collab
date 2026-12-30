import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { UserAvatar } from "@/components/user-avatar";
import type { PresenterUser } from "@/lib/presenter-comments";
import {
	estimateSlides,
	getPresenterCandidates,
	hasPresenter,
	splitSlides,
	type PresenterCandidate,
	type PresenterPart,
	type SlideContent,
} from "@/lib/presenter-split";
import { cn } from "@/lib/utils";

type SplitPresentersProps = {
	slides: { comments: string[][]; slideContents: SlideContent[] };
	presenterUsers: readonly PresenterUser[];
	/** Receives the presenter of each slide. */
	onSplit: (presenters: string[]) => void;
};

type PresenterRow = PresenterCandidate & { share: string };

const FULL_SHARE = "100";

function formatDuration(seconds: number): string {
	return seconds < 60 ? "under 1 min" : `about ${Math.round(seconds / 60)} min`;
}

function describePart({ start, end, seconds }: PresenterPart, totalSeconds: number): string {
	const slides = end - start === 1 ? `Slide ${end}` : `Slides ${start + 1}–${end}`;
	return `${slides} · ${formatDuration(seconds)} · ${Math.round((seconds / totalSeconds) * 100)}%`;
}

function SplitPresentersForm({
	slides,
	presenterUsers,
	onSplit,
	onClose,
}: SplitPresentersProps & { onClose: () => void }) {
	const [rows, setRows] = useState<PresenterRow[]>(() =>
		getPresenterCandidates(slides.comments, presenterUsers).map((candidate) => ({
			...candidate,
			share: FULL_SHARE,
		})),
	);
	const [newName, setNewName] = useState("");
	const estimates = useMemo(() => estimateSlides(slides.slideContents, slides.comments), [slides]);
	const totalSeconds = estimates.reduce((sum, { seconds }) => sum + seconds, 0);

	const included = rows.filter((row) => row.included);
	const sharesValid = included.every(({ share }) => Number(share) > 0);
	const parts = sharesValid
		? splitSlides(
				estimates,
				included.map(({ share }) => Number(share)),
			)
		: null;
	const addedName = newName.trim();
	const canAdd = addedName !== "" && !hasPresenter(rows, addedName);

	function updateRow(name: string, patch: Partial<PresenterRow>) {
		setRows(rows.map((row) => (row.name === name ? { ...row, ...patch } : row)));
	}

	function moveRow(index: number, offset: -1 | 1) {
		const next = [...rows];
		next.splice(index + offset, 0, ...next.splice(index, 1));
		setRows(next);
	}

	function addPresenter() {
		if (canAdd) {
			setRows([...rows, { name: addedName, image: null, included: true, share: FULL_SHARE }]);
			setNewName("");
		}
	}

	return (
		<form
			className="flex min-h-0 min-w-0 flex-col gap-4"
			onSubmit={(event) => {
				event.preventDefault();
				if (parts) {
					onSplit(
						parts.flatMap(({ start, end }, index) =>
							Array<string>(end - start).fill(included[index].name),
						),
					);
					onClose();
				}
			}}
		>
			<div className="flex min-h-0 flex-col gap-2">
				<div className="flex justify-between text-muted-foreground" aria-hidden>
					<span>Speaking order</span>
					<span>Share</span>
				</div>
				<ul className="-m-1 flex max-h-[45vh] flex-col gap-1 overflow-y-auto p-1">
					{rows.map((row, index) => {
						const part = row.included ? parts?.[included.indexOf(row)] : undefined;
						return (
							<li key={row.name} className="flex min-h-8 items-center gap-2">
								<Checkbox
									aria-label={`Include ${row.name}`}
									checked={row.included}
									onCheckedChange={(checked) => updateRow(row.name, { included: checked })}
								/>
								<UserAvatar name={row.name} image={row.image} size="sm" />
								<div className={cn("min-w-0 flex-1", !row.included && "opacity-60")}>
									<p className="truncate text-sm font-medium">{row.name}</p>
									{part && (
										<p className="truncate text-xs text-muted-foreground tabular-nums">
											{describePart(part, totalSeconds)}
										</p>
									)}
								</div>
								<Button
									type="button"
									variant="ghost"
									size="icon-xs"
									aria-label={`Move ${row.name} up`}
									disabled={index === 0}
									onClick={() => moveRow(index, -1)}
								>
									<ArrowUp />
								</Button>
								<Button
									type="button"
									variant="ghost"
									size="icon-xs"
									aria-label={`Move ${row.name} down`}
									disabled={index === rows.length - 1}
									onClick={() => moveRow(index, 1)}
								>
									<ArrowDown />
								</Button>
								<div className="flex w-20 shrink-0 items-center gap-1">
									<Input
										type="number"
										min={1}
										max={1000}
										aria-label={`Speaking share of ${row.name} in percent`}
										aria-invalid={row.included && !(Number(row.share) > 0)}
										className="text-right tabular-nums"
										disabled={!row.included}
										value={row.share}
										onChange={(event) => updateRow(row.name, { share: event.target.value })}
									/>
									<span aria-hidden>%</span>
								</div>
							</li>
						);
					})}
				</ul>
				<div className="flex gap-2">
					<Input
						aria-label="Add a presenter"
						placeholder="Add someone else"
						value={newName}
						maxLength={100}
						onChange={(event) => setNewName(event.target.value)}
						onKeyDown={(event) => {
							if (event.key === "Enter" && !event.nativeEvent.isComposing) {
								event.preventDefault();
								addPresenter();
							}
						}}
					/>
					<Button type="button" variant="outline" disabled={!canAdd} onClick={addPresenter}>
						<Plus /> Add
					</Button>
				</div>
			</div>
			<p role="status" className="text-muted-foreground">
				{included.length > estimates.length
					? `This deck has fewer slides than presenters. Choose up to ${estimates.length}.`
					: included.length === 0
						? "Choose at least one presenter."
						: !sharesValid
							? "Enter a share above 0% for each presenter."
							: `The whole deck takes ${formatDuration(totalSeconds)}. Splitting replaces the presenters set in it.`}
			</p>
			<DialogFooter>
				<DialogClose render={<Button type="button" variant="outline" />}>Cancel</DialogClose>
				<Button type="submit" disabled={!parts}>
					Split slides
				</Button>
			</DialogFooter>
		</form>
	);
}

export function SplitPresentersDialog({
	open,
	onOpenChange,
	...form
}: SplitPresentersProps & { open: boolean; onOpenChange: (open: boolean) => void }) {
	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="sm:max-w-md">
				<DialogHeader>
					<DialogTitle>Split between presenters</DialogTitle>
					<DialogDescription>
						Everyone gets consecutive slides that match their share of the speaking time. Title
						slides count less and demos count more. Set 50% for someone who should speak half as
						much as the others.
					</DialogDescription>
				</DialogHeader>
				<SplitPresentersForm {...form} onClose={() => onOpenChange(false)} />
			</DialogContent>
		</Dialog>
	);
}
