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
		<section aria-labelledby="project-folders-heading" className="min-w-0 space-y-2">
			<h2 id="project-folders-heading" className="px-3 text-xs font-medium text-muted-foreground">
				Folders
			</h2>
			<ul className="grid max-h-44 gap-1 overflow-y-auto p-0.5 sm:grid-cols-2 lg:max-h-none lg:grid-cols-1">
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
							className="group/folder relative flex min-w-0 items-center gap-1 rounded-lg py-2 pr-1 pl-2 transition-colors hover:bg-accent data-[drop-active=true]:bg-primary/10 data-[drop-active=true]:ring-2 data-[drop-active=true]:ring-primary"
						>
							<Link
								to="/"
								search={{ folder: folder.id }}
								aria-label={location ? `${location} / ${folder.name}` : folder.name}
								className="flex min-w-0 flex-1 items-center gap-2 rounded-lg outline-none before:absolute before:inset-0 before:rounded-lg focus-visible:before:ring-2 focus-visible:before:ring-ring"
							>
								<span className="grid size-6 shrink-0 place-items-center text-muted-foreground">
									<FolderIcon aria-hidden="true" className="size-4" />
								</span>
								<span className="flex min-w-0 flex-col">
									<span className="truncate text-sm font-medium">{folder.name}</span>
									{location && (
										<span className="truncate text-xs text-muted-foreground">{location}</span>
									)}
									<span className="text-xs text-muted-foreground tabular-nums">
										{count} {count === 1 ? "presentation" : "presentations"}
										{childCount > 0 &&
											` · ${childCount} ${childCount === 1 ? "subfolder" : "subfolders"}`}
									</span>
								</span>
							</Link>
							<div className="relative flex shrink-0 items-center pointer-fine:opacity-0 pointer-fine:group-hover/folder:opacity-100 pointer-fine:group-focus-within/folder:opacity-100">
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
