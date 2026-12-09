import { DataTable, type DataTableFeatures } from "@/components/data-table";
import { ProjectOverviewActions } from "@/components/project-overview-actions";
import type { ProjectDragSourceProps } from "@/hooks/use-project-folder-drag";
import { formatProjectDate } from "@/lib/project-list";
import type { OwnedProject, ProjectFolder, SharedProject } from "@/lib/types";
import { Link } from "@tanstack/react-router";
import type { ColumnDef, OnChangeFn, SortingState } from "@tanstack/react-table";

type ProjectTableRow = {
	id: string;
	name: string;
	createdAt: Date;
	updatedAt: Date;
	ownerName?: string;
	folderName?: string;
	dragProps?: ProjectDragSourceProps;
	owned?: { project: OwnedProject; folders: ProjectFolder[] };
};

type ProjectDataTableProps = (
	| {
			type: "owned";
			projects: (OwnedProject & { folderName?: string })[];
			folders: ProjectFolder[];
			getDragSourceProps: (project: OwnedProject) => ProjectDragSourceProps;
	  }
	| { type: "shared"; projects: SharedProject[] }
) & {
	onSortingChange: OnChangeFn<SortingState>;
	sorting: SortingState;
};

const nameColumn: ColumnDef<DataTableFeatures, ProjectTableRow> = {
	accessorKey: "name",
	header: "Name",
	cell: ({ row }) => (
		<div>
			<Link
				to="/presentations/$id"
				params={{ id: row.original.id }}
				{...row.original.dragProps}
				className="font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm [&[draggable=true]:active]:cursor-grabbing"
			>
				{row.original.name}
			</Link>
			{row.original.folderName && (
				<p className="text-xs text-muted-foreground">{row.original.folderName}</p>
			)}
		</div>
	),
};

const createdAtColumn: ColumnDef<DataTableFeatures, ProjectTableRow> = {
	accessorKey: "createdAt",
	header: "Created",
	cell: ({ row }) => (
		<span className="text-muted-foreground tabular-nums">
			{formatProjectDate(row.original.createdAt)}
		</span>
	),
};

const updatedAtColumn: ColumnDef<DataTableFeatures, ProjectTableRow> = {
	accessorKey: "updatedAt",
	header: "Updated",
	cell: ({ row }) => (
		<span className="text-muted-foreground tabular-nums">
			{formatProjectDate(row.original.updatedAt)}
		</span>
	),
};

const ownedColumns: ColumnDef<DataTableFeatures, ProjectTableRow>[] = [
	nameColumn,
	createdAtColumn,
	updatedAtColumn,
	{
		id: "actions",
		header: () => <span className="sr-only">Actions</span>,
		cell: ({ row }) => row.original.owned && <ProjectOverviewActions {...row.original.owned} />,
	},
];

const sharedColumns: ColumnDef<DataTableFeatures, ProjectTableRow>[] = [
	nameColumn,
	{
		accessorKey: "ownerName",
		header: "Owner",
	},
	createdAtColumn,
	updatedAtColumn,
];

export function ProjectDataTable(props: ProjectDataTableProps) {
	if (props.type === "owned") {
		const rows = props.projects.map((project) => ({
			id: project.id,
			name: project.name,
			createdAt: project.createdAt,
			updatedAt: project.updatedAt,
			folderName: project.folderName,
			dragProps: props.getDragSourceProps(project),
			owned: { project, folders: props.folders },
		}));

		return (
			<DataTable
				columns={ownedColumns}
				data={rows}
				getRowId={(row) => row.id}
				label="Presentations"
				onSortingChange={props.onSortingChange}
				sorting={props.sorting}
			/>
		);
	}

	const rows = props.projects.map((project) => ({
		id: project.projectId,
		name: project.projectName,
		createdAt: project.projectCreatedAt,
		updatedAt: project.updatedAt,
		ownerName: project.ownerName,
	}));

	return (
		<DataTable
			columns={sharedColumns}
			data={rows}
			getRowId={(row) => row.id}
			label="Shared presentations"
			onSortingChange={props.onSortingChange}
			sorting={props.sorting}
		/>
	);
}
