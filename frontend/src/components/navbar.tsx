import { Link, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { Check, ChevronDown, ChevronLeft, ChevronRight, LogOut } from "lucide-react";
import { signOut, useSession } from "@/lib/auth-client";
import { Button } from "@/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn, getInitials } from "@/lib/utils";
import { HelpDialog } from "./dialog/help-dialog";
import { ModeToggle } from "./mode-toggle";
import { useTheme } from "./theme-provider";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

type CollabStatus = "connecting" | "connected" | "disconnected" | "syncing";

type NavbarProps = {
	breadcrumb?: {
		projectName: string | null;
		fileName: string | null;
		folderId?: string;
		status?: CollabStatus;
	};
	actions?: React.ReactNode;
};

const STATUS_DOT: Record<CollabStatus, string> = {
	connected: "bg-emerald-500",
	connecting: "animate-pulse bg-amber-500",
	disconnected: "bg-red-500",
	syncing: "animate-pulse bg-amber-500",
};

const STATUS_LABEL: Record<CollabStatus, string> = {
	connected: "Connected",
	connecting: "Connecting…",
	disconnected: "Disconnected",
	syncing: "Project is syncing with Git…",
};

export default function Navbar({ breadcrumb, actions }: NavbarProps) {
	const { data, refetch } = useSession();
	const user = data?.user ?? null;
	const router = useRouter();
	const { theme, setTheme } = useTheme();

	const [busy, setBusy] = useState(false);

	const onLogout = async () => {
		setBusy(true);
		try {
			await signOut();
			await router.navigate({ href: "/login?autoSignIn=false" });
			await refetch();
			await router.invalidate();
		} finally {
			setBusy(false);
		}
	};

	if (!user) {
		return null;
	}
	return (
		<header className="flex min-h-13 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b bg-card px-3 py-2 sm:min-h-15 sm:gap-x-3 sm:px-5 lg:flex-nowrap">
			<Link
				to="/"
				search={{ folder: breadcrumb?.folderId }}
				aria-label={breadcrumb ? "Back to presentations" : "Marp Collab"}
				className="flex shrink-0 items-center gap-2 rounded-md text-base font-semibold tracking-tight hover:text-primary"
			>
				{breadcrumb && <ChevronLeft className="size-4 text-muted-foreground" />}
				<img src="/logo.svg" alt="" className="size-7" />
				<span className={breadcrumb ? "hidden lg:inline" : undefined}>Marp Collab</span>
			</Link>
			{breadcrumb ? (
				<nav
					aria-label="Breadcrumb"
					className="flex min-w-0 flex-1 items-center gap-2 border-l pl-3 text-sm"
				>
					<Link
						to="/"
						className="max-w-60 truncate font-semibold hover:underline"
						search={{ folder: breadcrumb.folderId }}
					>
						{breadcrumb.projectName ?? "Untitled"}
					</Link>
					{breadcrumb.fileName && (
						<>
							<ChevronRight className="hidden size-3.5 shrink-0 text-muted-foreground xl:block" />
							<span className="hidden max-w-48 truncate text-muted-foreground xl:block">
								{breadcrumb.fileName}
							</span>
						</>
					)}
					{breadcrumb.status && (
						<Tooltip>
							<TooltipTrigger
								render={
									<span
										className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground sm:ml-1"
										aria-label={STATUS_LABEL[breadcrumb.status]}
									>
										<span className={cn("size-2 rounded-full", STATUS_DOT[breadcrumb.status])} />
										<span className="hidden 2xl:inline">{STATUS_LABEL[breadcrumb.status]}</span>
									</span>
								}
							/>
							<TooltipContent>{STATUS_LABEL[breadcrumb.status]}</TooltipContent>
						</Tooltip>
					)}
				</nav>
			) : (
				<div className="flex-1" />
			)}
			{actions && (
				<div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5 max-sm:order-last max-sm:w-full sm:gap-2">
					{actions}
				</div>
			)}
			<div className="flex shrink-0 items-center gap-1 text-muted-foreground sm:border-l sm:pl-2">
				<HelpDialog />
				{!breadcrumb && <ModeToggle />}
				<DropdownMenu>
					<DropdownMenuTrigger
						render={
							<Button
								type="button"
								variant="ghost"
								aria-label="Account menu"
								className="h-9 gap-2 rounded-full px-0 sm:ml-1"
							>
								<span className="grid size-8 place-items-center rounded-full bg-primary/10 text-xs font-semibold text-primary dark:text-foreground">
									{getInitials(user.name) || "?"}
								</span>
								{!breadcrumb && (
									<>
										<span className="hidden max-w-40 truncate text-sm text-foreground sm:inline">
											{user.name}
										</span>
										<ChevronDown className="mr-1 hidden sm:block" />
									</>
								)}
							</Button>
						}
					/>
					<DropdownMenuContent align="end" className="w-56">
						<DropdownMenuGroup>
							<DropdownMenuLabel className="truncate text-sm text-foreground">
								{user.name}
							</DropdownMenuLabel>
							<DropdownMenuLabel className="truncate">{user.email}</DropdownMenuLabel>
						</DropdownMenuGroup>
						{breadcrumb && (
							<>
								<DropdownMenuSeparator />
								<DropdownMenuGroup>
									<DropdownMenuLabel>Theme</DropdownMenuLabel>
									{(["light", "dark", "system"] as const).map((value) => (
										<DropdownMenuItem
											key={value}
											className="capitalize"
											onClick={() => setTheme(value)}
										>
											{value}
											{theme === value && <Check className="ml-auto" />}
										</DropdownMenuItem>
									))}
								</DropdownMenuGroup>
							</>
						)}
						<DropdownMenuSeparator />
						<DropdownMenuItem disabled={busy} onClick={() => void onLogout()}>
							<LogOut />
							Logout
						</DropdownMenuItem>
					</DropdownMenuContent>
				</DropdownMenu>
			</div>
		</header>
	);
}
