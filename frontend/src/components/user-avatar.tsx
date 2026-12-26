import type { ComponentProps } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { getUserAvatarBackground, getUserInitials } from "@/lib/user-avatar";
import { cn } from "@/lib/utils";

const sizes = {
	xs: { avatar: "default", root: "size-5", fallback: "text-[11px]" },
	sm: { avatar: "sm", root: "", fallback: "group-data-[size=sm]/avatar:text-[10px]" },
	md: { avatar: "default", root: "size-9", fallback: "text-[13px]" },
	lg: { avatar: "lg", root: "", fallback: "text-[15px]" },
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
