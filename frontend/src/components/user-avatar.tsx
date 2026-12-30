import type { ComponentProps } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { getUserAvatarBackground, getUserInitials } from "@/lib/user-avatar";
import { cn } from "@/lib/utils";

const sizes = {
	xs: { avatar: "default", root: "size-4", fallback: "text-xs" },
	sm: { avatar: "sm", root: "size-6", fallback: "group-data-[size=sm]/avatar:text-xs" },
	md: { avatar: "default", root: "size-8", fallback: "text-xs" },
	lg: { avatar: "lg", root: "size-12", fallback: "text-sm" },
} as const;

type UserAvatarProps = Omit<ComponentProps<typeof Avatar>, "size" | "children"> & {
	name: string;
	image?: string | null;
	imageAlt?: string;
	size?: keyof typeof sizes;
};

export function UserAvatar({
	name,
	image,
	imageAlt = "",
	size = "md",
	className,
	...props
}: UserAvatarProps) {
	return (
		<Avatar
			size={sizes[size].avatar}
			className={cn("after:border-0", sizes[size].root, className)}
			{...props}
		>
			{image ? <AvatarImage src={image} alt={imageAlt} /> : null}
			<AvatarFallback
				className={cn("leading-none font-semibold text-white", sizes[size].fallback)}
				style={{ backgroundImage: getUserAvatarBackground(name) }}
			>
				{getUserInitials(name, size === "xs" ? 1 : 2)}
			</AvatarFallback>
		</Avatar>
	);
}
