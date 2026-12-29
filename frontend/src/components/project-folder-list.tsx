import { ProjectFolderDialog } from "@/components/dialog/project-folder";
import type { ProjectDropTargetProps } from "@/hooks/use-project-folder-drag";
import { getFolderPath } from "@/lib/project-folders";
import type { ProjectFolder } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Link } from "@tanstack/react-router";
import { CornerLeftUpIcon, FolderIcon, FolderOpenIcon } from "lucide-react";

export function ProjectFolderList({
	folders,
	allFolders,
	currentFolder,
	parentFolder,
	showLocation,
	presentationCounts,
	getDropTargetProps,
}: {
	folders: ProjectFolder[];
	allFolders: ReadonlyMap<string, ProjectFolder>;
	currentFolder?: ProjectFolder;
	parentFolder?: { id: string | null; name: string };
	showLocation: boolean;
	presentationCounts: ReadonlyMap<string, number>;
	getDropTargetProps: (folderId: string | null) => ProjectDropTargetProps;
}) {
	const childCounts = new Map<string, number>();
	for (const { parentId } of allFolders.values()) {
		if (parentId) {
			childCounts.set(parentId, (childCounts.get(parentId) ?? 0) + 1);
		}
	}

	return (
		<section aria-labelledby="project-folders-heading" className="flex flex-col gap-1">
			<h2
				id="project-folders-heading"
				className="px-3 py-1 text-xs font-medium text-muted-foreground"
			>
				Folders
			</h2>
			{currentFolder && parentFolder && (
				<div className="flex flex-col gap-1">
					<Link
						to="/"
						search={{ folder: parentFolder.id ?? undefined }}
						{...getDropTargetProps(parentFolder.id)}
						className="flex min-h-8 min-w-0 items-center gap-2 rounded-md px-3 py-1 text-sm font-medium text-muted-foreground transition-colors duration-150 ease-ui hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 data-[drop-active=true]:bg-primary-soft data-[drop-active=true]:text-primary-text data-[drop-active=true]:ring-2 data-[drop-active=true]:ring-primary"
					>
						<CornerLeftUpIcon aria-hidden="true" className="size-4 shrink-0" />
						<span className="truncate">Up to {parentFolder.name}</span>
					</Link>
					<div
						aria-current="location"
						className="flex min-h-8 min-w-0 items-center gap-2 rounded-md bg-primary-soft px-3 py-1 text-sm font-medium text-primary-text"
					>
						<FolderOpenIcon aria-hidden="true" className="size-4 shrink-0" />
						<span className="truncate">{currentFolder.name}</span>
					</div>
				</div>
			)}
			{folders.length > 0 && (
				<ul
					className={cn(
						"grid gap-1 sm:grid-cols-2 lg:grid-cols-1",
						currentFolder && "lg:ml-3 lg:border-l lg:border-border lg:pl-2",
					)}
				>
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
								className="group relative flex min-w-0 items-center gap-1 rounded-md px-3 py-2 transition-colors duration-150 ease-ui hover:bg-accent data-[drop-active=true]:bg-primary-soft data-[drop-active=true]:ring-2 data-[drop-active=true]:ring-primary"
							>
								<Link
									to="/"
									search={{ folder: folder.id }}
									aria-label={location ? `${location} / ${folder.name}` : folder.name}
									className="flex min-w-0 flex-1 items-center gap-2 rounded-md outline-none before:absolute before:inset-0 before:rounded-md focus-visible:before:ring-2 focus-visible:before:ring-ring/40"
								>
									<FolderIcon
										aria-hidden="true"
										className="size-4 shrink-0 text-muted-foreground"
									/>
									<span className="flex min-w-0 flex-col">
										<span className="truncate text-sm leading-5 font-medium">{folder.name}</span>
										{location && (
											<span className="truncate text-xs leading-4 text-muted-foreground">
												{location}
											</span>
										)}
										<span className="text-xs leading-4 text-muted-foreground tabular-nums">
											{count} {count === 1 ? "presentation" : "presentations"}
											{childCount > 0 &&
												` · ${childCount} ${childCount === 1 ? "subfolder" : "subfolders"}`}
										</span>
									</span>
								</Link>
								<div className="relative flex shrink-0 items-center gap-1 pointer-fine:opacity-0 group-focus-within:opacity-100 group-hover:opacity-100">
									<ProjectFolderDialog action="rename" folder={folder} />
									<ProjectFolderDialog action="delete" folder={folder} />
								</div>
							</li>
						);
					})}
				</ul>
			)}
		</section>
	);
}
