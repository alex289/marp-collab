import { Link, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { ChevronLeft, ChevronRight, CircleUserRound, EllipsisVertical, LogOut } from "lucide-react";
import { toast } from "sonner";
import { signOut, useSession } from "@/lib/auth-client";
import { forgetSession } from "@/lib/session";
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
import { cn } from "@/lib/utils";
import { AccountDialog } from "./dialog/account-dialog";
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
	const { setTheme } = useTheme();

	const [busy, setBusy] = useState(false);
	const [accountOpen, setAccountOpen] = useState(false);

	const onLogout = async () => {
		setBusy(true);
		try {
			const failed = await signOut().then(
				({ error }) => Boolean(error),
				() => true,
			);
			if (failed) {
				toast.error("Could not log out", { description: "You are still signed in. Try again." });
				return;
			}
			forgetSession();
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
		<header
			className={cn(
				"flex h-11 shrink-0 items-center gap-1 bg-background px-2 sm:gap-2",
				breadcrumb ? "border-b" : "border-b lg:border-t lg:border-b-0",
			)}
		>
			<Link
				to="/"
				search={{ folder: breadcrumb?.folderId }}
				aria-label={breadcrumb ? "Back to presentations" : "Marp Collab"}
				className={cn(
					"flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2 text-sm font-medium hover:bg-accent hover:text-accent-foreground",
					!breadcrumb && "lg:hidden",
				)}
			>
				{breadcrumb && <ChevronLeft className="size-4" />}
				<img src="/logo.svg" alt="" className="size-5" />
				<span className={cn("hidden sm:inline", !breadcrumb && "lg:hidden")}>Marp Collab</span>
			</Link>
			{breadcrumb ? (
				<nav
					aria-label="Breadcrumb"
					className="flex min-w-0 flex-1 items-center gap-1.5 text-sm sm:border-l sm:pl-3"
				>
					<Link
						to="/"
						className="max-w-60 truncate font-medium hover:underline"
						search={{ folder: breadcrumb.folderId }}
					>
						{breadcrumb.projectName ?? "Untitled"}
					</Link>
					{breadcrumb.fileName && (
						<>
							<ChevronRight className="hidden size-3.5 shrink-0 text-muted-foreground lg:block" />
							<span className="hidden max-w-48 truncate text-muted-foreground lg:block">
								{breadcrumb.fileName}
							</span>
						</>
					)}
					{breadcrumb.status ? (
						<Tooltip>
							<TooltipTrigger
								render={
									<span
										aria-label={STATUS_LABEL[breadcrumb.status]}
										className={cn(
											"ml-1 size-2 shrink-0 rounded-full",
											STATUS_DOT[breadcrumb.status],
										)}
									/>
								}
							/>
							<TooltipContent>{STATUS_LABEL[breadcrumb.status]}</TooltipContent>
						</Tooltip>
					) : null}
				</nav>
			) : (
				<span title={user.name} className="flex-1 truncate text-sm font-medium lg:pl-1.5">
					{user.name}
				</span>
			)}

			<div className="flex items-center gap-1 justify-self-end">
				{actions}
				<div
					className={cn(
						"hidden items-center gap-1 sm:flex sm:border-l sm:pl-2",
						!breadcrumb && "lg:gap-0.5 lg:border-l-0 lg:pl-0",
					)}
				>
					<HelpDialog />
					<ModeToggle />

					<Tooltip>
						<TooltipTrigger
							render={
								<Button
									type="button"
									variant="ghost"
									size="icon-sm"
									onClick={() => setAccountOpen(true)}
									aria-label="Account"
								>
									<CircleUserRound />
								</Button>
							}
						/>
						<TooltipContent>Account</TooltipContent>
					</Tooltip>

					<Tooltip>
						<TooltipTrigger
							render={
								<Button
									type="button"
									variant="ghost"
									size="icon-sm"
									onClick={onLogout}
									disabled={busy}
									aria-label="Logout"
								>
									<LogOut />
								</Button>
							}
						/>
						<TooltipContent>Logout</TooltipContent>
					</Tooltip>
				</div>

				<DropdownMenu>
					<DropdownMenuTrigger
						render={
							<Button
								type="button"
								variant="ghost"
								size="icon-sm"
								className="sm:hidden"
								aria-label="More options"
							>
								<EllipsisVertical />
							</Button>
						}
					/>
					<DropdownMenuContent align="end">
						<DropdownMenuGroup>
							<DropdownMenuLabel>Theme</DropdownMenuLabel>
							<DropdownMenuItem onClick={() => setTheme("light")}>Light</DropdownMenuItem>
							<DropdownMenuItem onClick={() => setTheme("dark")}>Dark</DropdownMenuItem>
							<DropdownMenuItem onClick={() => setTheme("system")}>System</DropdownMenuItem>
						</DropdownMenuGroup>
						<DropdownMenuSeparator />
						<DropdownMenuItem onClick={() => setAccountOpen(true)}>
							<CircleUserRound />
							Account
						</DropdownMenuItem>
						<DropdownMenuItem disabled={busy} onClick={() => void onLogout()}>
							<LogOut />
							Logout
						</DropdownMenuItem>
					</DropdownMenuContent>
				</DropdownMenu>
			</div>
			<AccountDialog open={accountOpen} onOpenChange={setAccountOpen} email={user.email} />
		</header>
	);
}
