import { useId, useMemo, useState, type FormEvent } from "react";
import { ArrowRightLeftIcon } from "lucide-react";
import ErrorAlert from "@/components/alerts/error-alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "@/components/ui/dialog";
import { Field, FieldGroup } from "@/components/ui/field";
import { Label } from "@/components/ui/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { useAdminMutation, type AdminProject, type AdminUser } from "@/lib/admin";

export function TransferOwnershipDialog({
	project,
	users,
}: {
	project: AdminProject;
	users: AdminUser[];
}) {
	const [open, setOpen] = useState(false);
	const [newOwnerId, setNewOwnerId] = useState<string | null>(null);
	const [keepPreviousOwner, setKeepPreviousOwner] = useState(false);
	const { submit, error, clearError, isSubmitting } = useAdminMutation();
	const ownerFieldId = useId();
	const keepFieldId = useId();
	const items = useMemo(
		() =>
			open
				? users
						.filter((user) => user.id !== project.ownerId)
						.map((user) => ({ value: user.id, label: `${user.name} (${user.email})` }))
				: [],
		[open, users, project.ownerId],
	);
	const newOwner = users.find((user) => user.id === newOwnerId);

	function handleOpenChange(next: boolean) {
		if (isSubmitting) {
			return;
		}
		setOpen(next);
		if (next) {
			setNewOwnerId(null);
			setKeepPreviousOwner(false);
			clearError();
		}
	}

	async function handleSubmit(event: FormEvent) {
		event.preventDefault();
		if (!newOwner || isSubmitting) {
			return;
		}
		const transferred = await submit(
			`/projects/${project.id}/transfer`,
			"POST",
			`${project.name} now belongs to ${newOwner.name}`,
			{ newOwnerId: newOwner.id, keepPreviousOwnerAsCollaborator: keepPreviousOwner },
		);
		if (transferred) {
			setOpen(false);
		}
	}

	return (
		<Dialog open={open} onOpenChange={handleOpenChange}>
			<DialogTrigger
				render={
					<Button type="button" size="sm" variant="ghost">
						<ArrowRightLeftIcon />
						Transfer ownership
						<span className="sr-only">of {project.name}</span>
					</Button>
				}
			/>
			<DialogContent className="sm:max-w-md">
				<form onSubmit={handleSubmit} className="flex flex-col gap-4">
					<DialogHeader>
						<DialogTitle>Transfer ownership</DialogTitle>
						<DialogDescription>
							Choose who should own{" "}
							<span className="font-medium text-foreground">{project.name}</span> instead of{" "}
							{project.ownerName}. Its storage counts toward the new owner's quota.
						</DialogDescription>
					</DialogHeader>
					<FieldGroup>
						<Field>
							<Label htmlFor={ownerFieldId}>New owner</Label>
							<Select
								items={items}
								value={newOwnerId}
								onValueChange={setNewOwnerId}
								disabled={isSubmitting}
							>
								<SelectTrigger id={ownerFieldId} className="w-full">
									<SelectValue placeholder="Select a user" />
								</SelectTrigger>
								<SelectContent>
									{items.map(({ value, label }) => (
										<SelectItem key={value} value={value}>
											{label}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</Field>
						<Field orientation="horizontal">
							<Checkbox
								id={keepFieldId}
								checked={keepPreviousOwner}
								onCheckedChange={setKeepPreviousOwner}
								disabled={isSubmitting}
							/>
							<Label htmlFor={keepFieldId}>
								Keep {project.ownerName} as a collaborator with full access
							</Label>
						</Field>
					</FieldGroup>
					{error && <ErrorAlert title="Could not transfer ownership" description={error} />}
					<DialogFooter>
						<DialogClose
							render={
								<Button type="button" variant="outline" disabled={isSubmitting}>
									Cancel
								</Button>
							}
						/>
						<Button type="submit" disabled={!newOwner || isSubmitting} aria-busy={isSubmitting}>
							Transfer
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
