import { useEffect, useMemo, useRef, useState } from "react";
import { useHotkey } from "@tanstack/react-hotkeys";
import { FileText, Layers } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "./ui/dialog";
import { Input } from "./ui/input";
import type { DeckFile } from "@/lib/types";
import { isEditableDeckFile } from "@/lib/file-types";
import type { OutlineItem } from "@/lib/outline";

type QuickFindProps = {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	files: DeckFile[];
	headings: OutlineItem[];
	lines: number[];
	onSlide: (index: number) => void;
	onFile: (file: DeckFile) => void;
};

function slideTitles(lines: number[], headings: OutlineItem[]) {
	const titles: string[] = [];
	let heading = 0;
	for (const [index, line] of lines.entries()) {
		while (heading < headings.length && headings[heading].line < line) {
			heading++;
		}
		const next = lines[index + 1] ?? Infinity;
		titles.push(headings[heading]?.line < next ? headings[heading].text : "");
	}
	return titles;
}

function QuickFindList({
	files,
	headings,
	lines,
	onSlide,
	onFile,
}: Omit<QuickFindProps, "open" | "onOpenChange">) {
	const [query, setQuery] = useState("");
	const [selected, setSelected] = useState(0);
	const highlighted = useRef<HTMLButtonElement>(null);
	const normalized = query.trim().toLowerCase();
	const allChoices = useMemo(
		() => [
			...slideTitles(lines, headings).map((title, index) => {
				const label = title || `Slide ${index + 1}`;
				const detail = title ? `Slide ${index + 1}` : "";
				return {
					id: `slide-${index}`,
					icon: Layers,
					label,
					detail,
					searchText: `${label} ${detail}`.toLowerCase(),
					run: () => onSlide(index),
				};
			}),
			...files.filter(isEditableDeckFile).map((file) => ({
				id: `file-${file.id}`,
				icon: FileText,
				label: file.id,
				detail: "File",
				searchText: `${file.id} file`.toLowerCase(),
				run: () => onFile(file),
			})),
		],
		[lines, headings, files, onSlide, onFile],
	);
	const choices = useMemo(
		() =>
			normalized
				? allChoices.filter((choice) => choice.searchText.includes(normalized))
				: allChoices,
		[allChoices, normalized],
	);
	const active = Math.min(selected, choices.length - 1);
	useEffect(() => {
		highlighted.current?.scrollIntoView({ block: "nearest" });
	}, [active, query]);

	return (
		<>
			<DialogTitle>Quick find</DialogTitle>
			<Input
				aria-label="Find a slide or file"
				placeholder="Find a slide or file…"
				value={query}
				onChange={(event) => {
					setQuery(event.target.value);
					setSelected(0);
				}}
				role="combobox"
				aria-expanded="true"
				aria-controls="jump-list"
				aria-activedescendant={active >= 0 ? `jump-${active}` : undefined}
				onKeyDown={(event) => {
					if (event.nativeEvent.isComposing || !choices.length) {
						return;
					}
					if (event.key === "Enter") {
						event.preventDefault();
						choices[active].run();
					}
					if (event.key === "ArrowDown" || event.key === "ArrowUp") {
						event.preventDefault();
						setSelected(
							(active + (event.key === "ArrowDown" ? 1 : -1) + choices.length) % choices.length,
						);
					}
				}}
			/>
			<div
				id="jump-list"
				role="listbox"
				aria-label="Slides and files"
				className="max-h-[50svh] overflow-y-auto"
			>
				{choices.map(({ id, icon: Icon, label, detail, run }, index) => (
					<button
						key={id}
						type="button"
						ref={index === active ? highlighted : null}
						role="option"
						aria-selected={index === active}
						id={`jump-${index}`}
						tabIndex={-1}
						onClick={run}
						className="flex min-h-8 w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm transition-colors duration-150 ease-ui hover:bg-accent aria-selected:bg-primary-soft aria-selected:text-primary-text"
					>
						<Icon className="size-4 shrink-0" />
						<span className="min-w-0 flex-1 truncate">{label}</span>
						<span className="text-xs text-muted-foreground tabular-nums">{detail}</span>
					</button>
				))}
			</div>
			{choices.length === 0 && (
				<p role="status" className="text-center text-muted-foreground">
					No matching slides or files
				</p>
			)}
		</>
	);
}

export function QuickFindDialog({ open, onOpenChange, ...navigation }: QuickFindProps) {
	useHotkey("Mod+K", () => onOpenChange(true), { enabled: !open, ignoreInputs: false });

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="sm:max-w-md">
				<QuickFindList
					{...navigation}
					onSlide={(index) => {
						onOpenChange(false);
						navigation.onSlide(index);
					}}
					onFile={(file) => {
						onOpenChange(false);
						navigation.onFile(file);
					}}
				/>
			</DialogContent>
		</Dialog>
	);
}
