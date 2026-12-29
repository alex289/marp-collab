import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Label } from "./ui/label";
import { updateProject, useProject } from "@/lib/project";
import { useRouter } from "@tanstack/react-router";

type ProjectNameSettingProps = {
	projectId: string;
};

export const ProjectNameSetting = ({ projectId }: ProjectNameSettingProps) => {
	const { project, isProjectOwner: isOwner, mutate } = useProject(projectId);
	const router = useRouter();

	// Null while the user has not edited the field, so it follows the saved name.
	const [draftName, setDraftName] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const currentName = project?.name ?? "";
	const name = draftName ?? currentName;

	const trimmed = name.trim();
	const canSave = isOwner && !saving && trimmed.length > 0 && trimmed !== currentName;

	const handleSave = async () => {
		if (!canSave) {
			return;
		}

		setSaving(true);
		setError(null);

		try {
			const res = await updateProject(projectId, { name: trimmed });
			if (!res.ok) {
				setError("Could not rename project");
				return;
			}
			await mutate();
			setDraftName(null);
		} catch {
			setError("Could not rename project");
			return;
		} finally {
			setSaving(false);
		}
		await router.invalidate();
	};

	return (
		<div className="flex flex-col gap-2">
			<Label htmlFor="project-name" className="text-xs font-medium">
				Project name
			</Label>
			<div className="flex items-center gap-2">
				<Input
					id="project-name"
					value={name}
					onChange={(e) => setDraftName(e.target.value)}
					onKeyDown={(e) => {
						if (e.key === "Enter") {
							void handleSave();
						}
					}}
					disabled={!isOwner || saving}
					maxLength={255}
					aria-label="Project name"
				/>
				<Button
					type="button"
					variant="default"
					onClick={() => void handleSave()}
					disabled={!canSave}
				>
					Save
				</Button>
			</div>
			{error ? (
				<p className="text-xs text-destructive">{error}</p>
			) : !isOwner ? (
				<p className="text-xs text-muted-foreground">Only the project owner can rename it</p>
			) : null}
		</div>
	);
};
