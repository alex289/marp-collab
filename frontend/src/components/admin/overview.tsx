import { RefreshCwIcon } from "lucide-react";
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
		<>
			<div className="flex items-start justify-between gap-3">
				<div className="min-w-0">
					<h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Admin</h1>
					<p className="mt-1 text-sm text-muted-foreground">
						Manage users, storage and presentation ownership
					</p>
				</div>
				<Button type="button" variant="outline" disabled={isRefreshing} onClick={onRefresh}>
					<RefreshCwIcon className={cn(isRefreshing && "animate-spin")} />
					Refresh
				</Button>
			</div>
			<dl className="grid grid-cols-3 divide-x rounded-lg border bg-background">
				<Stat
					label="Users"
					value={summary?.total}
					detail={summary && `${summary.admins} ${summary.admins === 1 ? "admin" : "admins"}`}
				/>
				<Stat
					label="Presentations"
					value={projects?.length}
					detail={sharedCount === undefined ? undefined : `${sharedCount} shared`}
				/>
				<Stat
					label="Storage used"
					value={summary && formatBytes(summary.storageUsedBytes)}
					detail={summary && `${formatBytes(summary.storageLimitBytes)} quota per user`}
				/>
			</dl>
		</>
	);
}

function Stat({
	label,
	value,
	detail,
}: {
	label: string;
	value?: string | number;
	detail?: string;
}) {
	return (
		<div className="min-w-0 px-3 py-3 sm:px-4">
			<dt className="text-xs font-medium text-muted-foreground">{label}</dt>
			<dd className="mt-1 text-lg font-semibold tracking-tight tabular-nums sm:text-xl">
				{value ?? <span className="text-muted-foreground">–</span>}
			</dd>
			<dd className="min-h-4 text-xs text-muted-foreground tabular-nums">{detail}</dd>
		</div>
	);
}
