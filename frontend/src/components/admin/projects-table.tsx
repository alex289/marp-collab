import { useMemo } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { DataTable, type DataTableFeatures } from "@/components/data-table";
import type { AdminProject, AdminUser } from "@/lib/admin";
import { formatBytes } from "@/lib/format-bytes";
import { formatProjectDate } from "@/lib/project-list";
import { TransferOwnershipDialog } from "./transfer-ownership-dialog";

type ProjectColumn = ColumnDef<DataTableFeatures, AdminProject>;

const dataColumns: ProjectColumn[] = [
	{
		accessorKey: "name",
		header: "Name",
		cell: ({ row }) => <span className="font-medium">{row.original.name}</span>,
	},
	{
		accessorKey: "ownerName",
		header: "Owner",
		cell: ({ row }) => (
			<div>
				{row.original.ownerName}
				<p className="text-muted-foreground">{row.original.ownerEmail}</p>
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
		cell: ({ row }) => <span className="tabular-nums">{row.original.collaboratorCount}</span>,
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
			data={projects}
			emptyMessage="No presentations"
			getRowId={(project) => project.id}
			label="Presentations"
		/>
	);
}
