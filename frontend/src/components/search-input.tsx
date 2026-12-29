import { useRef } from "react";
import { useHotkey } from "@tanstack/react-hotkeys";
import { SearchIcon } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Kbd, KbdGroup } from "@/components/ui/kbd";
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
		<div className={cn("relative h-8 w-full", className)}>
			<SearchIcon className="pointer-events-none absolute top-1/2 left-2 size-4 -translate-y-1/2 text-muted-foreground" />
			<Input
				ref={inputRef}
				type="search"
				value={value}
				onChange={(event) => onValueChange(event.target.value)}
				placeholder={placeholder}
				aria-label={label}
				className={cn("h-full pl-8", isEmpty && "lg:pr-16")}
			/>
			{isEmpty && (
				<KbdGroup
					aria-hidden="true"
					className="pointer-events-none absolute top-1/2 right-2 hidden -translate-y-1/2 lg:inline-flex"
				>
					<Kbd>{isMacPlatform() ? "⌘" : "Ctrl"}</Kbd>
					<Kbd>K</Kbd>
				</KbdGroup>
			)}
		</div>
	);
}
