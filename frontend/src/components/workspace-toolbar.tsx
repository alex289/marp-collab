import { useState, useRef, useEffect } from "react";
import { useHotkey } from "@tanstack/react-hotkeys";
import {
	ChevronLeft,
	ChevronRight,
	Columns2,
	Eye,
	FileText,
	Layers,
	PencilLine,
	Search,
} from "lucide-react";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "./ui/dialog";
import { Input } from "./ui/input";
import { Kbd } from "./ui/kbd";
import { ToggleGroup, ToggleGroupItem } from "./ui/toggle-group";
import type { DeckFile } from "@/lib/types";
import { isEditableDeckFile } from "@/lib/file-types";
import { isMacPlatform } from "@/lib/utils";
import type { OutlineItem } from "@/lib/outline";

const layouts = [
	{ value: "write", label: "Write", icon: PencilLine },
	{ value: "split", label: "Split", icon: Columns2 },
	{ value: "preview", label: "Preview", icon: Eye },
] as const;
export type WorkspaceLayout = (typeof layouts)[number]["value"];

type NavigationProps = {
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

function QuickFind({ files, headings, lines, onSlide, onFile }: NavigationProps) {
	const [query, setQuery] = useState("");
	const [selected, setSelected] = useState(0);
	const highlighted = useRef<HTMLButtonElement>(null);
	const normalized = query.trim().toLowerCase();
	const choices = [
		...slideTitles(lines, headings).map((title, index) => {
			return {
				id: `slide-${index}`,
				icon: Layers,
				label: title || `Slide ${index + 1}`,
				detail: title ? `Slide ${index + 1}` : "",
				run: () => onSlide(index),
			};
		}),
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

export function WorkspaceToolbar({
	layout,
	onLayout,
	current,
	...navigation
}: NavigationProps & {
	layout: WorkspaceLayout;
	onLayout: (layout: WorkspaceLayout) => void;
	current: number | null;
}) {
	const [open, setOpen] = useState(false);
	useHotkey("Mod+K", () => setOpen(true), { enabled: !open, ignoreInputs: false });
	const count = navigation.lines.length;
	return (
		<div className="flex shrink-0 items-center justify-between gap-1 border-b bg-card px-2 py-1.5 sm:grid sm:grid-cols-[1fr_auto_1fr] sm:px-4">
			<div className="flex items-center gap-1">
				<Dialog open={open} onOpenChange={setOpen}>
					<DialogTrigger
						render={
							<Button
								variant="ghost"
								aria-label="Quick find"
								className="gap-2 text-muted-foreground"
							>
								<Search />
								<span className="hidden sm:inline">Quick find</span>
								<Kbd className="hidden sm:inline-flex">{isMacPlatform() ? "⌘" : "Ctrl "}K</Kbd>
							</Button>
						}
					/>
					<DialogContent className="sm:max-w-md">
						<QuickFind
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
			</div>
			<ToggleGroup
				aria-label="Workspace layout"
				className="bg-muted p-0.5"
				value={[layout]}
				onValueChange={(values) => {
					const next = layouts.find((item) => item.value === values[0]);
					if (next) {
						onLayout(next.value);
					}
				}}
			>
				{layouts.map(({ value, label, icon: Icon }) => (
					<ToggleGroupItem
						key={value}
						value={value}
						title={label}
						aria-label={label}
						className="gap-1.5 text-muted-foreground aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-sm"
					>
						<Icon />
						<span className="hidden min-[500px]:inline">{label}</span>
					</ToggleGroupItem>
				))}
			</ToggleGroup>
			<div className="flex items-center justify-end gap-1">
				{current !== null && count > 0 && (
					<>
						<Button
							variant="ghost"
							size="icon"
							aria-label="Previous slide"
							disabled={current === 0}
							onClick={() => navigation.onSlide(current - 1)}
						>
							<ChevronLeft />
						</Button>
						<span className="text-xs whitespace-nowrap tabular-nums">
							<span className="hidden sm:inline">Slide </span>
							{current + 1} / {count}
						</span>
						<Button
							variant="ghost"
							size="icon"
							aria-label="Next slide"
							disabled={current + 1 >= count}
							onClick={() => navigation.onSlide(current + 1)}
						>
							<ChevronRight />
						</Button>
					</>
				)}
			</div>
		</div>
	);
}
