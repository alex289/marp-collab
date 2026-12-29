import { useMemo } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { PresentationIcon, UsersRoundIcon } from "lucide-react";
import { DataTable, type DataTableFeatures } from "@/components/data-table";
import { Badge } from "@/components/ui/badge";
import { formatBytes } from "@/lib/account";
import type { AdminProject, AdminUser } from "@/lib/admin";
import { formatProjectDate } from "@/lib/project-list";
import { TransferOwnershipDialog } from "./transfer-ownership-dialog";

type ProjectColumn = ColumnDef<DataTableFeatures, AdminProject>;

const dataColumns: ProjectColumn[] = [
	{
		accessorKey: "name",
		header: "Name",
		cell: ({ row }) => (
			<div className="flex items-center gap-3">
				<div className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
					<PresentationIcon className="size-4" aria-hidden="true" />
				</div>
				<div>
					<p className="text-sm font-medium">{row.original.name}</p>
					<p className="text-xs text-muted-foreground">
						Created {formatProjectDate(row.original.createdAt)}
					</p>
				</div>
			</div>
		),
	},
	{
		accessorKey: "ownerName",
		header: "Owner",
		cell: ({ row }) => (
			<div>
				<p className="text-sm font-medium">{row.original.ownerName}</p>
				<p className="text-xs text-muted-foreground">{row.original.ownerEmail}</p>
			</div>
		),
	},
	{
		accessorKey: "storageBytes",
		header: "Storage",
		cell: ({ row }) => (
			<span className="tabular-nums">{formatBytes(row.original.storageBytes)}</span>
		),
	},
	{
		accessorKey: "collaboratorCount",
		header: "Collaborators",
		cell: ({ row }) =>
			row.original.collaboratorCount > 0 ? (
				<Badge variant="secondary" className="tabular-nums">
					<UsersRoundIcon />
					{row.original.collaboratorCount}
				</Badge>
			) : (
				<span className="text-muted-foreground">None</span>
			),
	},
	{
		id: "updatedAt",
		accessorFn: (project) => new Date(project.updatedAt),
		header: "Updated",
		cell: ({ row }) => (
			<span className="text-muted-foreground tabular-nums">
				{formatProjectDate(row.original.updatedAt)}
			</span>
		),
	},
];

export function AdminProjectsTable({
	projects,
	users,
}: {
	projects: AdminProject[];
	users: AdminUser[];
}) {
	const columns = useMemo<ProjectColumn[]>(
		() => [
			...dataColumns,
			{
				id: "actions",
				header: () => <span className="sr-only">Actions</span>,
				cell: ({ row }) => (
					<div className="flex justify-end">
						<TransferOwnershipDialog project={row.original} users={users} />
					</div>
				),
			},
		],
		[users],
	);
	return (
		<DataTable
			columns={columns}
			comfortable
			data={projects}
			getRowId={(project) => project.id}
			label="Presentations"
		/>
	);
}
