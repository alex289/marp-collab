import { useMemo } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { ShieldMinusIcon, ShieldPlusIcon, ShieldUserIcon, Trash2Icon } from "lucide-react";
import { DataTable, type DataTableFeatures } from "@/components/data-table";
import { StorageMeter } from "@/components/storage-meter";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAdminMutation, type AdminUser } from "@/lib/admin";
import { formatProjectDate } from "@/lib/project-list";
import { getInitials } from "@/lib/utils";
import { ConfirmDialog } from "./confirm-dialog";

type UserColumn = ColumnDef<DataTableFeatures, AdminUser>;

function createColumns(currentUserId: string): UserColumn[] {
	return [
		{
			accessorKey: "name",
			header: "Name",
			cell: ({ row: { original: user } }) => (
				<div className="flex items-center gap-3">
					<Avatar aria-hidden="true" className="size-9">
						<AvatarFallback className="bg-primary/10 text-xs font-medium text-primary dark:text-sky-300">
							{getInitials(user.name).slice(0, 2)}
						</AvatarFallback>
					</Avatar>
					<div>
						<div className="flex items-center gap-2 text-sm font-medium">
							{user.name}
							{user.id === currentUserId && <Badge variant="outline">You</Badge>}
						</div>
						<p className="text-muted-foreground">{user.email}</p>
					</div>
				</div>
			),
		},
		{
			accessorKey: "role",
			header: "Role",
			cell: ({ row }) =>
				row.original.role === "admin" ? (
					<Badge className="bg-primary/10 text-primary dark:text-sky-300">
						<ShieldUserIcon />
						Admin
					</Badge>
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
			cell: ({ row: { original: user } }) => (
				<StorageMeter
					usedBytes={user.storageUsedBytes}
					limitBytes={user.storageLimitBytes}
					label={`Storage used by ${user.name}`}
					className="w-44 xl:w-56"
				/>
			),
		},
		{
			id: "createdAt",
			accessorFn: (user) => new Date(user.createdAt),
			header: "Joined",
			cell: ({ row }) => (
				<span className="text-muted-foreground tabular-nums">
					{formatProjectDate(row.original.createdAt)}
				</span>
			),
		},
		{
			id: "actions",
			header: () => <span className="sr-only">Actions</span>,
			cell: ({ row }) => {
				const isCurrentUser = row.original.id === currentUserId;
				return (
					<div className="flex items-center justify-end gap-1">
						<ChangeRoleDialog user={row.original} disabled={isCurrentUser} />
						<DeleteUserDialog user={row.original} disabled={isCurrentUser} />
					</div>
				);
			},
		},
	];
}

export function AdminUsersTable({
	users,
	currentUserId,
}: {
	users: AdminUser[];
	currentUserId: string;
}) {
	const columns = useMemo(() => createColumns(currentUserId), [currentUserId]);
	return (
		<DataTable
			columns={columns}
			comfortable
			data={users}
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
				<Button type="button" variant="ghost" disabled={disabled}>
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
					size="icon"
					variant="ghost"
					className="hover:bg-destructive/10 hover:text-destructive dark:hover:bg-destructive/20"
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
