import { useState } from "react";
import { ListTree } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { SidebarGroup, SidebarGroupContent, SidebarGroupLabel } from "@/components/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { OutlineItem } from "@/lib/outline";
import {
	resolvePresenterBadge,
	type PresenterBadge,
	type PresenterUser,
} from "@/lib/presenter-comments";
import { Button } from "./ui/button";

type OutlinePanelProps = {
	items: OutlineItem[];
	isMarkdown: boolean;
	presenterUsers?: readonly PresenterUser[];
	onSelectLine: (line: number) => void;
};

function OutlineHeadingButton({
	item,
	presenter,
	onSelectLine,
}: {
	item: OutlineItem;
	presenter: PresenterBadge | null;
	onSelectLine: (line: number) => void;
}) {
	const [tooltipOpen, setTooltipOpen] = useState(false);

	return (
		<Button
			type="button"
			variant="ghost"
			onClick={() => onSelectLine(item.line)}
			onFocus={(event) => {
				if (presenter && event.currentTarget.matches(":focus-visible")) {
					setTooltipOpen(true);
				}
			}}
			onBlur={() => setTooltipOpen(false)}
			className="flex min-w-0 justify-start gap-2 px-2 py-1.5 text-xs"
			style={{
				paddingLeft: `${1 + (item.level - 1) * 0.75}rem`,
			}}
		>
			<span className="min-w-6 shrink-0 text-right font-mono text-muted-foreground tabular-nums">
				{item.line}
			</span>
			<span className="min-w-0 flex-1 truncate text-left text-foreground">{item.text}</span>
			{presenter ? (
				<Tooltip open={tooltipOpen} onOpenChange={setTooltipOpen}>
					<TooltipTrigger
						render={
							<Avatar
								key={presenter.image ?? "fallback"}
								role="img"
								aria-label={`Presenter: ${presenter.name}`}
								className="size-5 shrink-0 ring-1 ring-border/50 after:border-0"
							>
								{presenter.image ? <AvatarImage src={presenter.image} alt="" /> : null}
								<AvatarFallback
									aria-hidden
									className="text-[9px] font-semibold text-white"
									style={{ backgroundColor: presenter.color }}
								>
									{presenter.initials}
								</AvatarFallback>
							</Avatar>
						}
					/>
					<TooltipContent side="right">Presenter: {presenter.name}</TooltipContent>
				</Tooltip>
			) : null}
		</Button>
	);
}

export const OutlinePanel = ({
	items,
	isMarkdown,
	presenterUsers = [],
	onSelectLine,
}: OutlinePanelProps) => {
	const baseUrl = typeof window === "undefined" ? undefined : window.location.href;

	return (
		<SidebarGroup className="h-full">
			<SidebarGroupLabel className="flex items-center gap-2 pb-2 pl-0">
				<ListTree className="size-4" />
				<span>Outline</span>
			</SidebarGroupLabel>
			<SidebarGroupContent className="h-full min-h-0 overflow-y-auto pr-1">
				{!isMarkdown ? (
					<p className="px-2 text-xs text-muted-foreground">
						Outline is available for Markdown files
					</p>
				) : items.length === 0 ? (
					<p className="px-2 text-xs text-muted-foreground">No headings in this file</p>
				) : (
					<div className="grid min-w-0 gap-1">
						{items.map((item) => (
							<OutlineHeadingButton
								key={`${item.line}:${item.text}`}
								item={item}
								presenter={resolvePresenterBadge(item.presenter, presenterUsers, baseUrl)}
								onSelectLine={onSelectLine}
							/>
						))}
					</div>
				)}
			</SidebarGroupContent>
		</SidebarGroup>
	);
};
