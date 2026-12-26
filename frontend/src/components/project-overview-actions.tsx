import ErrorAlert from "@/components/alerts/error-alert";
import { DeleteProjectDialog } from "@/components/dialog/delete-project";
import { RenameProjectDialog } from "@/components/dialog/rename-project";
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
import { Label } from "@/components/ui/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { getFolderPath, PROJECT_LIST_URL, useProjectListMutation } from "@/lib/project-folders";
import type { OwnedProject, ProjectFolder } from "@/lib/types";
import { FolderInputIcon } from "lucide-react";
import { useId, useMemo, useState } from "react";

type ProjectOverviewActionsProps = { project: OwnedProject; folders: ProjectFolder[] };
const TOP_LEVEL = "top-level";

export function ProjectOverviewActions({ project, folders }: ProjectOverviewActionsProps) {
	return (
		<div className="flex items-center justify-end gap-1">
			{folders.length > 0 && <MoveProjectDialog project={project} folders={folders} />}
			<RenameProjectDialog project={project} />
			<DeleteProjectDialog project={project} />
		</div>
	);
}

function MoveProjectDialog({ project, folders }: ProjectOverviewActionsProps) {
	const currentFolder = project.folderId ?? TOP_LEVEL;
	const [open, setOpen] = useState(false);
	const [destination, setDestination] = useState(currentFolder);
	const { submit, error, clearError, isSubmitting } = useProjectListMutation();
	const destinationId = useId();
	const items = useMemo(() => {
		if (!open) {
			return [];
		}
		const foldersById = new Map(folders.map((folder) => [folder.id, folder]));
		return [
			{ value: TOP_LEVEL, label: "Presentations (top level)" },
			...folders
				.map((folder) => ({
					value: folder.id,
					label: getFolderPath(folder.id, foldersById)
						.map(({ name }) => name)
						.join(" / "),
				}))
				.sort((left, right) => left.label.localeCompare(right.label)),
		];
	}, [open, folders]);
	const canSubmit =
		!isSubmitting &&
		destination !== currentFolder &&
		items.some((item) => item.value === destination);

	function handleOpenChange(next: boolean) {
		if (isSubmitting) {
			return;
		}
		setOpen(next);
		if (next) {
			setDestination(currentFolder);
			clearError();
		}
	}

	async function handleSubmit(event: React.FormEvent) {
		event.preventDefault();
		if (!canSubmit) {
			return;
		}
		const folderId = destination === TOP_LEVEL ? null : destination;
		if (await submit(`${PROJECT_LIST_URL}/${project.id}/folder`, "PATCH", { folderId })) {
			setOpen(false);
		}
	}

	return (
		<Dialog open={open} onOpenChange={handleOpenChange}>
			<DialogTrigger
				render={
					<Button
						type="button"
						size="icon-sm"
						variant="ghost"
						aria-label={`Move ${project.name}`}
						title="Move presentation"
					>
						<FolderInputIcon />
					</Button>
				}
			/>
			<DialogContent className="sm:max-w-md">
				<form onSubmit={handleSubmit} className="flex flex-col gap-3">
					<DialogHeader>
						<DialogTitle>Move presentation</DialogTitle>
						<DialogDescription>Choose where to move {project.name}.</DialogDescription>
					</DialogHeader>
					<FieldGroup>
						<Field>
							<Label htmlFor={destinationId}>Destination folder</Label>
							<Select
								items={items}
								value={destination}
								onValueChange={(value) => {
									if (value !== null) {
										setDestination(value);
									}
								}}
								disabled={isSubmitting}
							>
								<SelectTrigger id={destinationId} className="w-full">
									<SelectValue />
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
					</FieldGroup>
					{error && <ErrorAlert title="Could not move presentation" description={error} />}
					<DialogFooter>
						<DialogClose
							render={
								<Button type="button" variant="outline" disabled={isSubmitting}>
									Cancel
								</Button>
							}
						/>
						<Button type="submit" disabled={!canSubmit} aria-busy={isSubmitting}>
							Move
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
