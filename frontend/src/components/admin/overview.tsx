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
			<div className="flex items-start justify-between gap-4">
				<div className="min-w-0">
					<h1 className="text-2xl leading-8 font-semibold tracking-[-0.02em]">Admin</h1>
					<p className="mt-1 text-sm text-muted-foreground">
						Manage users, storage and presentation ownership
					</p>
				</div>
				<Button type="button" variant="outline" disabled={isRefreshing} onClick={onRefresh}>
					<RefreshCwIcon className={cn(isRefreshing && "animate-spin")} />
					Refresh
				</Button>
			</div>
			<dl className="grid grid-cols-3 divide-x rounded-lg border bg-background shadow-xs">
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
		<div className="min-w-0 p-4 sm:p-6">
			<dt className="text-xs font-medium text-muted-foreground">{label}</dt>
			<dd className="mt-1 text-xl leading-7 font-semibold tracking-[-0.01em] tabular-nums sm:text-2xl sm:leading-8">
				{value ?? <span className="text-muted-foreground">–</span>}
			</dd>
			<dd className="mt-1 min-h-4 text-xs leading-4 text-muted-foreground tabular-nums">
				{detail}
			</dd>
		</div>
	);
}
