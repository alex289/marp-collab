import { ProjectFolderDialog } from "@/components/dialog/project-folder";
import type { ProjectDropTargetProps } from "@/hooks/use-project-folder-drag";
import { getFolderPath } from "@/lib/project-folders";
import type { ProjectFolder } from "@/lib/types";
import { Link } from "@tanstack/react-router";
import { FolderIcon } from "lucide-react";

export function ProjectFolderList({
	folders,
	allFolders,
	showLocation,
	presentationCounts,
	getDropTargetProps,
}: {
	folders: ProjectFolder[];
	allFolders: ReadonlyMap<string, ProjectFolder>;
	showLocation: boolean;
	presentationCounts: ReadonlyMap<string, number>;
	getDropTargetProps: (folderId: string) => ProjectDropTargetProps;
}) {
	const childCounts = new Map<string, number>();
	for (const { parentId } of allFolders.values()) {
		if (parentId) {
			childCounts.set(parentId, (childCounts.get(parentId) ?? 0) + 1);
		}
	}

	return (
		<section aria-labelledby="project-folders-heading" className="space-y-3">
			<h2 id="project-folders-heading" className="text-sm font-medium text-muted-foreground">
				Folders
			</h2>
			<ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
				{folders.map((folder) => {
					const count = presentationCounts.get(folder.id) ?? 0;
					const childCount = childCounts.get(folder.id) ?? 0;
					const location =
						showLocation && folder.parentId
							? getFolderPath(folder.parentId, allFolders)
									.map(({ name }) => name)
									.join(" / ")
							: undefined;
					return (
						<li
							key={folder.id}
							{...getDropTargetProps(folder.id)}
							className="relative flex min-w-0 items-center gap-2 rounded-lg bg-card p-4 ring-1 ring-foreground/10 transition-colors hover:ring-foreground/25 data-[drop-active=true]:bg-primary/10 data-[drop-active=true]:ring-2 data-[drop-active=true]:ring-primary"
						>
							<Link
								to="/"
								search={{ folder: folder.id }}
								aria-label={location ? `${location} / ${folder.name}` : folder.name}
								className="flex min-w-0 flex-1 items-center gap-3 rounded-lg outline-none before:absolute before:inset-0 before:rounded-lg focus-visible:before:ring-2 focus-visible:before:ring-ring"
							>
								<span className="grid size-8 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
									<FolderIcon aria-hidden="true" className="size-4" />
								</span>
								<span className="flex min-w-0 flex-col">
									<span className="truncate text-sm font-medium">{folder.name}</span>
									{location && (
										<span className="truncate text-xs text-muted-foreground">{location}</span>
									)}
									<span className="truncate text-xs text-muted-foreground tabular-nums">
										{count} {count === 1 ? "presentation" : "presentations"}
										{childCount > 0 &&
											` · ${childCount} ${childCount === 1 ? "subfolder" : "subfolders"}`}
									</span>
								</span>
							</Link>
							<div className="relative flex shrink-0 items-center gap-1">
								<ProjectFolderDialog action="rename" folder={folder} />
								<ProjectFolderDialog action="delete" folder={folder} />
							</div>
						</li>
					);
				})}
			</ul>
		</section>
	);
}
