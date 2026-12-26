import { useMemo } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { ShieldMinusIcon, ShieldPlusIcon, Trash2Icon } from "lucide-react";
import { DataTable, type DataTableFeatures } from "@/components/data-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAdminMutation, type AdminUser } from "@/lib/admin";
import { formatBytes } from "@/lib/format-bytes";
import { ConfirmDialog } from "./confirm-dialog";

type UserColumn = ColumnDef<DataTableFeatures, AdminUser>;

const dataColumns: UserColumn[] = [
	{
		accessorKey: "name",
		header: "Name",
		cell: ({ row }) => <span className="font-medium">{row.original.name}</span>,
	},
	{ accessorKey: "email", header: "Email" },
	{
		accessorKey: "role",
		header: "Role",
		cell: ({ row }) =>
			row.original.role === "admin" ? (
				<Badge>Admin</Badge>
			) : (
				<Badge variant="secondary">User</Badge>
			),
	},
	{
		accessorKey: "projectCount",
		header: "Presentations",
		cell: ({ row }) => <span className="tabular-nums">{row.original.projectCount}</span>,
	},
	{
		accessorKey: "storageUsedBytes",
		header: "Storage",
		cell: ({ row }) => (
			<span className="tabular-nums">
				{formatBytes(row.original.storageUsedBytes)}{" "}
				<span className="text-muted-foreground">
					/ {formatBytes(row.original.storageLimitBytes)}
				</span>
			</span>
		),
	},
];

export function AdminUsersTable({
	users,
	currentUserId,
}: {
	users: AdminUser[];
	currentUserId: string;
}) {
	const columns = useMemo<UserColumn[]>(
		() => [
			...dataColumns,
			{
				id: "actions",
				header: () => <span className="sr-only">Actions</span>,
				cell: ({ row }) => {
					const isCurrentUser = row.original.id === currentUserId;
					return (
						<div className="flex items-center justify-end gap-1">
							{isCurrentUser && <span className="mr-1 text-muted-foreground">You</span>}
							<ChangeRoleDialog user={row.original} disabled={isCurrentUser} />
							<DeleteUserDialog user={row.original} disabled={isCurrentUser} />
						</div>
					);
				},
			},
		],
		[currentUserId],
	);
	return (
		<DataTable
			columns={columns}
			data={users}
			emptyMessage="No users"
			getRowId={(user) => user.id}
			label="Users"
		/>
	);
}

function ChangeRoleDialog({ user, disabled }: { user: AdminUser; disabled: boolean }) {
	const { submit, error, clearError, isSubmitting } = useAdminMutation();
	const promote = user.role !== "admin";
	const action = promote ? "Promote" : "Demote";
	return (
		<ConfirmDialog
			trigger={
				<Button type="button" size="sm" variant="ghost" disabled={disabled}>
					{promote ? <ShieldPlusIcon /> : <ShieldMinusIcon />}
					{action}
					<span className="sr-only">{user.name}</span>
				</Button>
			}
			title={promote ? "Promote to administrator" : "Demote administrator"}
			description={
				<>
					<span className="font-medium text-foreground">{user.name}</span> ({user.email}){" "}
					{promote
						? "will be able to manage all users, delete accounts and transfer any presentation."
						: "will lose access to the admin panel. Their presentations are not affected."}
				</>
			}
			confirmLabel={action}
			error={error}
			isSubmitting={isSubmitting}
			onOpen={clearError}
			onConfirm={() =>
				submit(
					`/users/${user.id}/role`,
					"PATCH",
					promote ? `${user.name} is now an administrator` : `${user.name} is now a regular user`,
					{ role: promote ? "admin" : "user" },
				)
			}
		/>
	);
}

function DeleteUserDialog({ user, disabled }: { user: AdminUser; disabled: boolean }) {
	const { submit, error, clearError, isSubmitting } = useAdminMutation();
	const presentations =
		user.projectCount === 1 ? "1 presentation" : `${user.projectCount} presentations`;
	return (
		<ConfirmDialog
			trigger={
				<Button
					type="button"
					size="icon-sm"
					variant="ghost"
					disabled={disabled}
					aria-label={`Delete ${user.name}`}
					title="Delete user"
				>
					<Trash2Icon />
				</Button>
			}
			title="Delete user"
			description={
				<>
					This permanently deletes <span className="font-medium text-foreground">{user.name}</span>{" "}
					({user.email}) and every presentation they own ({presentations}), including for
					collaborators. Transfer presentations you want to keep first. This action cannot be
					undone.
				</>
			}
			confirmLabel={isSubmitting ? "Deleting…" : "Delete user"}
			destructive
			error={error}
			isSubmitting={isSubmitting}
			onOpen={clearError}
			onConfirm={() => submit(`/users/${user.id}`, "DELETE", `${user.name} was deleted`)}
		/>
	);
}
