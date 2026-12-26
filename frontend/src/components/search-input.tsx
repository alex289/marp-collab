import { useRef } from "react";
import { useHotkey } from "@tanstack/react-hotkeys";
import { SearchIcon } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn, isMacPlatform } from "@/lib/utils";

export function SearchInput({
	value,
	onValueChange,
	placeholder,
	label,
	className,
}: {
	value: string;
	onValueChange: (value: string) => void;
	placeholder: string;
	label: string;
	className?: string;
}) {
	const inputRef = useRef<HTMLInputElement>(null);
	useHotkey("Mod+K", () => {
		inputRef.current?.focus();
		inputRef.current?.select();
	});
	const isEmpty = value.trim() === "";

	return (
		<div className={cn("relative h-9 w-full", className)}>
			<SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
			<Input
				ref={inputRef}
				type="search"
				value={value}
				onChange={(event) => onValueChange(event.target.value)}
				placeholder={placeholder}
				aria-label={label}
				className={cn("h-full bg-card pl-9 shadow-xs", isEmpty && "lg:pr-18")}
			/>
			{isEmpty && (
				<kbd
					aria-hidden="true"
					className="pointer-events-none absolute top-1/2 right-2 hidden -translate-y-1/2 items-center gap-1 rounded border border-border/80 bg-muted/60 px-1.5 py-0.5 font-sans text-[11px] leading-none font-medium text-muted-foreground lg:inline-flex"
				>
					<span>{isMacPlatform() ? "⌘" : "Ctrl"}</span>
					<span className="text-muted-foreground/60">+</span>
					<span>K</span>
				</kbd>
			)}
		</div>
	);
}
