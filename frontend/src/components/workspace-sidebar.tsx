import type { ComponentProps } from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export const sidebarItemClass =
	"flex items-center gap-1 rounded-lg px-1 py-2 text-xs font-medium text-muted-foreground hover:bg-accent lg:gap-2 lg:px-3 lg:text-sm";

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
