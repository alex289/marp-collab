import { useEffect, useRef, useState } from "react";
import { useHotkey } from "@tanstack/react-hotkeys";
import { FileText, Layers, Search } from "lucide-react";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "./ui/dialog";
import { Input } from "./ui/input";
import type { DeckFile } from "@/lib/types";
import { isEditableDeckFile } from "@/lib/file-types";
import { isMacPlatform } from "@/lib/utils";
import type { OutlineItem } from "@/lib/outline";

type QuickFindProps = {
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

function QuickFindList({ files, headings, lines, onSlide, onFile }: QuickFindProps) {
	const [query, setQuery] = useState("");
	const [selected, setSelected] = useState(0);
	const highlighted = useRef<HTMLButtonElement>(null);
	const normalized = query.trim().toLowerCase();
	const choices = [
		...slideTitles(lines, headings).map((title, index) => ({
			id: `slide-${index}`,
			icon: Layers,
			label: title || `Slide ${index + 1}`,
			detail: title ? `Slide ${index + 1}` : "",
			run: () => onSlide(index),
		})),
		...files.filter(isEditableDeckFile).map((file) => ({
			id: `file-${file.id}`,
			icon: FileText,
			label: file.id,
			detail: "File",
			run: () => onFile(file),
		})),
	].filter((choice) => `${choice.label} ${choice.detail}`.toLowerCase().includes(normalized));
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
						className="flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-left text-sm hover:bg-muted aria-selected:bg-primary/10 aria-selected:text-primary dark:aria-selected:text-sky-300"
					>
						<Icon className="size-4 shrink-0" />
						<span className="min-w-0 flex-1 truncate">{label}</span>
						<span className="text-xs tabular-nums">{detail}</span>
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

export function QuickFindDialog(navigation: QuickFindProps) {
	const [open, setOpen] = useState(false);
	useHotkey("Mod+K", () => setOpen(true), { enabled: !open, ignoreInputs: false });

	return (
		<Dialog open={open} onOpenChange={setOpen}>
			<DialogTrigger
				render={
					<Button
						variant="outline"
						size="sm"
						aria-label="Quick find"
						className="gap-2 bg-card/60 px-2.5 text-muted-foreground hover:text-foreground"
					>
						<Search className="size-3.5" />
						<span className="hidden md:inline">Quick find</span>
						<kbd
							aria-hidden="true"
							className="hidden items-center gap-1 rounded border border-border/80 bg-muted/60 px-1.5 py-0.5 font-sans text-[11px] leading-none font-medium text-muted-foreground md:inline-flex"
						>
							<span>{isMacPlatform() ? "⌘" : "Ctrl"}</span>
							<span className="text-muted-foreground/60">+</span>
							<span>K</span>
						</kbd>
					</Button>
				}
			/>
			<DialogContent className="sm:max-w-md">
				<QuickFindList
					{...navigation}
					onSlide={(index) => {
						setOpen(false);
						navigation.onSlide(index);
					}}
					onFile={(file) => {
						setOpen(false);
						navigation.onFile(file);
					}}
				/>
			</DialogContent>
		</Dialog>
	);
}
