import type { ComponentProps } from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export const sidebarItemClass =
	"flex min-h-8 items-center gap-2 rounded-md px-3 py-1 text-xs font-medium text-muted-foreground transition-colors duration-150 ease-ui hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 lg:text-sm";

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
				"flex-1 justify-center aria-pressed:bg-primary-soft aria-pressed:text-primary-text lg:justify-start",
				className,
			)}
			{...props}
		>
			<Icon className="hidden size-4 shrink-0 sm:block" />
			{children}
		</button>
	);
}
