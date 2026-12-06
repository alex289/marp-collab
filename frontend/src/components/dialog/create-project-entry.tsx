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
} from "@/components/ui/dialog";
import { Field, FieldGroup } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getProjectFilesErrorMessage } from "@/features/project-files/project-files-client";
import { useState } from "react";

type EntryKind = "file" | "folder";

const ENTRY_COPY: Record<
	EntryKind,
	{
		title: string;
		description: React.ReactNode;
		inputId: string;
		label: string;
		placeholder: string;
		errorTitle: string;
	}
> = {
	file: {
		title: "New File",
		description: (
			<>
				Enter a file name ending in <code>.md</code> or <code>.css</code>. Use <code>/</code> to
				create subfolders.
			</>
		),
		inputId: "file-name",
		label: "File name",
		placeholder: "slides.md",
		errorTitle: "Failed to create file",
	},
	folder: {
		title: "New Folder",
		description: (
			<>
				Use <code>/</code> to create nested folders.
			</>
		),
		inputId: "folder-name",
		label: "Folder name",
		placeholder: "assets",
		errorTitle: "Failed to create folder",
	},
};

type Props = {
	kind: EntryKind;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	onCreate: (name: string) => Promise<void>;
};

export function CreateProjectEntryDialog({ kind, open, onOpenChange, onCreate }: Props) {
	const [name, setName] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [isSubmitting, setIsSubmitting] = useState(false);
	const copy = ENTRY_COPY[kind];

	function handleOpenChange(next: boolean) {
		onOpenChange(next);
		if (!next) {
			setName("");
			setError(null);
			setIsSubmitting(false);
		}
	}

	async function handleSubmit(e: React.FormEvent) {
		e.preventDefault();
		setIsSubmitting(true);
		setError(null);

		try {
			await onCreate(kind === "folder" ? name.trim() : name);
			handleOpenChange(false);
		} catch (requestError) {
			setError(
				getProjectFilesErrorMessage(
					requestError,
					"An unexpected error occurred. Please try again.",
				),
			);
		} finally {
			setIsSubmitting(false);
		}
	}

	return (
		<Dialog open={open} onOpenChange={handleOpenChange}>
			<DialogContent className="sm:max-w-md">
				<form onSubmit={handleSubmit} className="flex flex-col gap-3">
					<DialogHeader>
						<DialogTitle>{copy.title}</DialogTitle>
						<DialogDescription>{copy.description}</DialogDescription>
					</DialogHeader>
					<FieldGroup>
						<Field>
							<Label htmlFor={copy.inputId}>{copy.label}</Label>
							<Input
								id={copy.inputId}
								name={copy.inputId}
								placeholder={copy.placeholder}
								value={name}
								onChange={(e) => setName(e.target.value)}
								required
							/>
						</Field>
					</FieldGroup>
					{error && <ErrorAlert title={copy.errorTitle} description={error} />}
					<DialogFooter>
						<DialogClose
							render={
								<Button variant="outline" type="button" disabled={isSubmitting}>
									Cancel
								</Button>
							}
						/>
						<Button type="submit" disabled={isSubmitting}>
							{isSubmitting ? "Creating..." : "Create"}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
