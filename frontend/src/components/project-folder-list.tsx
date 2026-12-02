import { ProjectFolderDialog } from "@/components/dialog/project-folder";
import type { ProjectDropTargetProps } from "@/hooks/use-project-folder-drag";
import type { ProjectFolder } from "@/lib/types";
import { Link } from "@tanstack/react-router";
import { FolderIcon } from "lucide-react";

export function ProjectFolderList({
	folders,
	presentationCounts,
	getDropTargetProps,
}: {
	folders: ProjectFolder[];
	presentationCounts: ReadonlyMap<string, number>;
	getDropTargetProps: (folderId: string) => ProjectDropTargetProps;
}) {
	return (
		<section aria-labelledby="project-folders-heading" className="space-y-2">
			<h2 id="project-folders-heading" className="text-sm font-semibold">
				Folders
			</h2>
			<ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
				{folders.map((folder) => {
					const count = presentationCounts.get(folder.id) ?? 0;
					return (
						<li
							key={folder.id}
							{...getDropTargetProps(folder.id)}
							className="relative flex min-w-0 items-center gap-2 rounded-lg border bg-card p-3 transition-colors hover:border-foreground/25 data-[drop-active=true]:border-primary data-[drop-active=true]:bg-primary/10 data-[drop-active=true]:ring-2 data-[drop-active=true]:ring-primary/30"
						>
							<Link
								to="/"
								search={{ folder: folder.id }}
								aria-label={folder.name}
								className="flex min-w-0 flex-1 items-center gap-3 rounded-lg outline-none before:absolute before:inset-0 before:rounded-lg focus-visible:before:ring-2 focus-visible:before:ring-ring"
							>
								<span className="grid size-9 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
									<FolderIcon aria-hidden="true" className="size-4" />
								</span>
								<span className="flex min-w-0 flex-col">
									<span className="truncate text-sm font-medium">{folder.name}</span>
									<span className="text-xs text-muted-foreground">
										{count} {count === 1 ? "presentation" : "presentations"}
									</span>
								</span>
							</Link>
							<div className="relative flex shrink-0">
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
