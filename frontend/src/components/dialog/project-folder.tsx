import ErrorAlert from "@/components/alerts/error-alert";
import { Button } from "@/components/ui/button";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PROJECT_LIST_URL, useProjectListMutation } from "@/lib/project-folders";
import type { ProjectFolder } from "@/lib/types";
import { FolderPlusIcon, PencilIcon, Trash2Icon } from "lucide-react";
import { useId, useState } from "react";

type ProjectFolderDialogProps =
	| { action: "create"; folder?: never; parentId: string | null }
	| { action: "rename" | "delete"; folder: ProjectFolder; parentId?: never };

const folderActions = {
	create: { label: "Create folder", method: "POST", icon: FolderPlusIcon },
	rename: { label: "Rename folder", method: "PATCH", icon: PencilIcon },
	delete: { label: "Delete folder", method: "DELETE", icon: Trash2Icon },
} as const;

export function ProjectFolderDialog({ action, folder, parentId }: ProjectFolderDialogProps) {
	const [open, setOpen] = useState(false);
	const [name, setName] = useState("");
	const nameId = useId();
	const { submit, error, clearError, isSubmitting } = useProjectListMutation();
	const { label, method, icon: Icon } = folderActions[action];
	const isDelete = action === "delete";
	const trimmedName = name.trim();
	const canSubmit =
		!isSubmitting && (isDelete || (trimmedName.length > 0 && trimmedName !== folder?.name));

	function handleOpenChange(next: boolean) {
		if (isSubmitting) {
			return;
		}
		setOpen(next);
		if (next) {
			setName(folder?.name ?? "");
			clearError();
		}
	}

	async function handleSubmit(event: React.FormEvent) {
		event.preventDefault();
		if (!canSubmit) {
			return;
		}
		const collection = `${PROJECT_LIST_URL}/folders`;
		const url = folder ? `${collection}/${folder.id}` : collection;
		if (await submit(url, method, isDelete ? undefined : { name: trimmedName, parentId })) {
			setOpen(false);
		}
	}

	return (
		<Dialog open={open} onOpenChange={handleOpenChange}>
			<DialogTrigger
				render={
					folder ? (
						<Button
							type="button"
							variant="ghost"
							size="icon-xs"
							className={
								isDelete
									? "hover:bg-destructive/10 hover:text-destructive dark:hover:bg-destructive/20"
									: undefined
							}
							aria-label={`${label} ${folder.name}`}
							title={label}
						>
							<Icon />
						</Button>
					) : (
						<Button type="button" variant="outline">
							<Icon /> New folder
						</Button>
					)
				}
			/>
			<DialogContent className="sm:max-w-md">
				<form onSubmit={handleSubmit} className="flex flex-col gap-4">
					<DialogHeader>
						<DialogTitle>{label}</DialogTitle>
						{isDelete && (
							<DialogDescription>
								Presentations in <span className="font-medium">{folder.name}</span> will return to{" "}
								{folder.parentId ? "its parent folder" : "the main overview"}. Delete any subfolders
								first.
							</DialogDescription>
						)}
					</DialogHeader>
					{!isDelete && (
						<FieldGroup>
							<Field>
								<Label htmlFor={nameId}>Folder name</Label>
								<Input
									id={nameId}
									value={name}
									onChange={(event) => setName(event.target.value)}
									maxLength={255}
									required
									disabled={isSubmitting}
								/>
							</Field>
						</FieldGroup>
					)}
					{error && <ErrorAlert title="Could not save folder" description={error} />}
					<DialogFooter>
						<DialogClose
							render={
								<Button type="button" variant="outline" disabled={isSubmitting}>
									Cancel
								</Button>
							}
						/>
						<Button
							type="submit"
							variant={isDelete ? "destructive" : "default"}
							disabled={!canSubmit}
							aria-busy={isSubmitting}
						>
							{label}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
