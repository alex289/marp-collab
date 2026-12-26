import {
	GaugeIcon,
	HardDriveIcon,
	PresentationIcon,
	RefreshCwIcon,
	ShieldUserIcon,
	UsersRoundIcon,
	type LucideIcon,
} from "lucide-react";
import { ContourLines } from "@/components/library-feature";
import { Button } from "@/components/ui/button";
import { formatBytes } from "@/lib/account";
import type { AdminProject, AdminUser } from "@/lib/admin";
import { summarizeUsers } from "@/lib/admin-overview";
import { cn } from "@/lib/utils";

export function AdminOverview({
	users,
	projects,
	isRefreshing,
	onRefresh,
}: {
	users?: AdminUser[];
	projects?: AdminProject[];
	isRefreshing: boolean;
	onRefresh: () => void;
}) {
	const summary = users && summarizeUsers(users);
	const sharedCount = projects?.filter((project) => project.collaboratorCount > 0).length;

	return (
		<section
			aria-label="Instance overview"
			className="relative isolate flex flex-col gap-5 overflow-hidden rounded-xl border border-primary/10 bg-linear-to-r from-sky-50/60 to-sky-100 p-4 sm:p-6 dark:from-sky-950/30 dark:to-sky-900/50"
		>
			<ContourLines />
			<div className="flex items-start justify-between gap-4">
				<div className="min-w-0">
					<p className="flex items-center gap-1.5 text-xs font-medium text-primary dark:text-sky-300">
						<ShieldUserIcon className="size-3.5" />
						Admin
					</p>
					<h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">
						Instance overview
					</h1>
					<p className="mt-1 text-sm text-muted-foreground">
						Manage users, storage and presentation ownership
					</p>
				</div>
				<Button
					type="button"
					variant="outline"
					size="lg"
					className="bg-card"
					disabled={isRefreshing}
					onClick={onRefresh}
				>
					<RefreshCwIcon className={cn(isRefreshing && "animate-spin")} />
					Refresh
				</Button>
			</div>
			<dl className="grid grid-cols-2 gap-3 xl:grid-cols-4">
				<Stat
					icon={UsersRoundIcon}
					label="Total users"
					value={summary?.total}
					detail={summary && `${summary.admins} ${summary.admins === 1 ? "admin" : "admins"}`}
				/>
				<Stat
					icon={PresentationIcon}
					label="Presentations"
					value={projects?.length}
					detail={sharedCount === undefined ? undefined : `${sharedCount} with collaborators`}
				/>
				<Stat
					icon={HardDriveIcon}
					label="Storage used"
					value={summary && formatBytes(summary.storageUsedBytes)}
					detail={
						summary &&
						(summary.largest
							? `Most by ${summary.largest.name} (${formatBytes(summary.largest.storageUsedBytes)})`
							: "Nothing stored yet")
					}
				/>
				<Stat
					icon={GaugeIcon}
					label="Quota per user"
					value={summary && formatBytes(summary.storageLimitBytes)}
					detail={
						summary &&
						(summary.nearLimit === 0
							? "No one is close to the limit"
							: `${summary.nearLimit} ${summary.nearLimit === 1 ? "user" : "users"} close to the limit`)
					}
				/>
			</dl>
		</section>
	);
}

function Stat({
	icon: Icon,
	label,
	value,
	detail,
}: {
	icon: LucideIcon;
	label: string;
	value?: string | number;
	detail?: string;
}) {
	return (
		<div className="min-w-0 rounded-lg border bg-card p-3 shadow-xs sm:p-4">
			<dt className="flex items-center justify-between gap-2 text-xs font-medium text-muted-foreground">
				{label}
				<Icon className="size-4 shrink-0 text-primary dark:text-sky-300" aria-hidden="true" />
			</dt>
			<dd className="mt-2 text-xl font-semibold tracking-tight tabular-nums sm:text-2xl">
				{value ?? <span className="text-muted-foreground">–</span>}
			</dd>
			<dd className="mt-0.5 min-h-4 text-xs wrap-anywhere text-muted-foreground">{detail}</dd>
		</div>
	);
}
