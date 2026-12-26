import { useRef, type ComponentProps } from "react";
import { useHotkey } from "@tanstack/react-hotkeys";
import { SearchIcon, type LucideIcon } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn, isMacPlatform } from "@/lib/utils";

export const sidebarItemClass =
	"flex items-center gap-1 rounded-lg px-1 py-2 text-xs font-medium text-muted-foreground hover:bg-accent lg:gap-2 lg:px-3 lg:text-sm";

export function SidebarSearch({
	value,
	onValueChange,
	placeholder,
	label,
}: {
	value: string;
	onValueChange: (value: string) => void;
	placeholder: string;
	label: string;
}) {
	const inputRef = useRef<HTMLInputElement>(null);
	useHotkey("Mod+K", () => {
		inputRef.current?.focus();
		inputRef.current?.select();
	});
	const isEmpty = value.trim() === "";

	return (
		<div className="relative w-full">
			<SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
			<Input
				ref={inputRef}
				type="search"
				value={value}
				onChange={(event) => onValueChange(event.target.value)}
				placeholder={placeholder}
				aria-label={label}
				className={cn("h-9 bg-card pl-9 shadow-xs", isEmpty && "lg:pr-18")}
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

export function SidebarNavButton({
	icon: Icon,
	className,
	children,
	...props
}: ComponentProps<"button"> & { icon: LucideIcon }) {
	return (
		<button
			type="button"
			className={cn(
				sidebarItemClass,
				"flex-1 justify-center aria-pressed:bg-primary/10 aria-pressed:text-primary lg:justify-start dark:aria-pressed:text-sky-300",
				className,
			)}
			{...props}
		>
			<Icon className="hidden size-4 shrink-0 sm:block" />
			{children}
		</button>
	);
}
