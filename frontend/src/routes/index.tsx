import ErrorAlert from "@/components/alerts/error-alert";
import { ConnectAiAssistantDialog } from "@/components/dialog/connect-ai-assistant";
import { CreatePresentationDialog } from "@/components/dialog/create-presentation";
import { ProjectFolderDialog } from "@/components/dialog/project-folder";
import { Button } from "@/components/ui/button";
import { LoadingScreen } from "@/components/loading-screen";
import Navbar from "@/components/navbar";
import { ProjectDataTable } from "@/components/project-data-table";
import { ProjectFolderList } from "@/components/project-folder-list";
import { ProjectOverviewActions } from "@/components/project-overview-actions";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
	Select,
	SelectContent,
	SelectGroup,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useProjectFolderDrag, type ProjectDragSourceProps } from "@/hooks/use-project-folder-drag";
import { fetcher } from "@/lib/fetcher";
import { getFolderPath, PROJECT_LIST_URL } from "@/lib/project-folders";
import {
	filterAndSortProjects,
	formatProjectDate,
	type ProjectSortOption,
} from "@/lib/project-list";
import type { OwnedProject, ProjectFolder, ProjectListResponse } from "@/lib/types";
import { Link, createFileRoute } from "@tanstack/react-router";
import type { OnChangeFn, SortingState } from "@tanstack/react-table";
import {
	PanelsTopLeftIcon,
	SearchIcon,
	PlugIcon,
	ChevronRightIcon,
	LayoutGridIcon,
	TablePropertiesIcon,
	UsersIcon,
} from "lucide-react";
import { useState } from "react";
import useSWR from "swr";

export const Route = createFileRoute("/")({
	validateSearch: (search): { folder?: string; shared?: boolean } => ({
		shared: search.shared === true || undefined,
		folder: typeof search.folder === "string" ? search.folder : undefined,
	}),
	component: RootComponent,
});

type ProjectView = "grid" | "table";

const tableSortingByOption: Record<ProjectSortOption, SortingState> = {
	alphabetical: [{ id: "name", desc: false }],
	created: [{ id: "createdAt", desc: true }],
	updated: [{ id: "updatedAt", desc: true }],
};

const sortOptionByColumn: Record<string, ProjectSortOption> = {
	name: "alphabetical",
	createdAt: "created",
	updatedAt: "updated",
};

const sortSelectItems = [
	{ value: "created", label: "Last created" },
	{ value: "updated", label: "Last updated" },
	{ value: "alphabetical", label: "Alphabetical" },
];

function RootComponent() {
	const { folder: requestedFolderId, shared } = Route.useSearch();
	const [search, setSearch] = useState<{ folderId?: string; query: string }>({ query: "" });
	const [sortOption, setSortOption] = useState<ProjectSortOption>("created");
	const [tableSorting, setTableSorting] = useState<SortingState>(tableSortingByOption.created);
	const [view, setView] = useState<ProjectView>("grid");

	const { data, isLoading } = useSWR<ProjectListResponse>(PROJECT_LIST_URL, fetcher);

	const projects = data?.projects ?? [];
	const sharedProjects = data?.sharedProjects ?? [];
	const folders = data?.folders ?? [];
	const foldersById = new Map(folders.map((folder) => [folder.id, folder]));
	const folder = !shared && requestedFolderId ? foldersById.get(requestedFolderId) : undefined;
	const folderId = folder?.id ?? null;
	const folderPath = folder ? getFolderPath(folder.id, foldersById) : [];
	const ancestors = [{ id: null, name: "All presentations" }, ...folderPath.slice(0, -1)];
	const scope = shared ? "shared" : folder?.id;
	const query = search.folderId === scope ? search.query : "";
	const normalizedQuery = query.trim().toLocaleLowerCase();
	const hasQuery = normalizedQuery.length > 0;
	const foldersInScope = new Set(
		folder && hasQuery
			? folders
					.filter(({ id }) =>
						getFolderPath(id, foldersById).some((entry) => entry.id === folder.id),
					)
					.map(({ id }) => id)
			: folder
				? [folder.id]
				: [],
	);
	const visibleFolders = folders.filter(
		(entry) =>
			(hasQuery
				? !folder || (entry.id !== folderId && foldersInScope.has(entry.id))
				: (entry.parentId ?? null) === folderId) &&
			(shared || entry.name.toLocaleLowerCase().includes(normalizedQuery)),
	);
	const {
		getDragSourceProps,
		getDropTargetProps,
		error: moveError,
		clearError: clearMoveError,
	} = useProjectFolderDrag(projects, [
		...visibleFolders.map(({ id }) => id),
		...(folder ? ancestors.map(({ id }) => id) : []),
	]);

	const presentationCounts = new Map<string, number>();
	for (const { folderId } of projects) {
		if (folderId) {
			presentationCounts.set(folderId, (presentationCounts.get(folderId) ?? 0) + 1);
		}
	}

	const projectsInView = folder
		? projects.filter(
				(project) => project.folderId !== null && foldersInScope.has(project.folderId),
			)
		: hasQuery
			? projects
			: projects.filter((project) => !project.folderId);
	const visibleProjects = filterAndSortProjects(
		projectsInView,
		query,
		sortOption,
		(project) => project,
	).map((project) => ({
		...project,
		folderName:
			hasQuery && project.folderId
				? getFolderPath(project.folderId, foldersById)
						.map(({ name }) => name)
						.join(" / ")
				: undefined,
	}));
	const visibleSharedProjects = filterAndSortProjects(
		sharedProjects,
		query,
		sortOption,
		(project) => ({
			name: project.projectName,
			createdAt: project.projectCreatedAt,
			updatedAt: project.updatedAt,
		}),
	);
	const hasContent = shared
		? sharedProjects.length > 0
		: projects.length > 0 || sharedProjects.length > 0 || folders.length > 0;
	let emptyMessage: string | undefined;
	if (hasQuery && visibleFolders.length === 0 && (folder || !visibleSharedProjects.length)) {
		emptyMessage = "No presentations match your search";
	} else if (!hasQuery && folder && visibleFolders.length === 0) {
		emptyMessage = "This folder is empty";
	} else if (!hasQuery && !folder && projects.length === 0) {
		emptyMessage = "No presentations yet";
	}
	const handleSortOptionChange = (value: ProjectSortOption) => {
		setSortOption(value);
		setTableSorting(tableSortingByOption[value]);
	};
	const handleTableSortingChange: OnChangeFn<SortingState> = (updater) => {
		const nextSorting = typeof updater === "function" ? updater(tableSorting) : updater;
		const nextSortOption = sortOptionByColumn[nextSorting[0]?.id];

		setTableSorting(nextSorting);
		if (nextSortOption) {
			setSortOption(nextSortOption);
		}
	};

	if (isLoading) {
		return <LoadingScreen />;
	}

	return (
		<div className="grid min-h-svh grid-cols-1 grid-rows-[auto_auto_1fr_auto] bg-background text-foreground lg:grid-cols-[16rem_minmax(0,1fr)] lg:grid-rows-[auto_1fr_auto]">
			<div className="col-span-full">
				<Navbar />
			</div>
			<aside className="flex min-w-0 flex-col gap-3 border-b bg-sidebar p-4 lg:gap-6 lg:border-r lg:border-b-0 lg:py-6">
				<nav aria-label="Library" className="flex gap-1 text-sm font-medium lg:flex-col">
					<Link
						to="/"
						search={{}}
						className="flex min-w-0 items-center gap-2 rounded-lg px-3 py-2 hover:bg-accent"
						activeOptions={{ exact: true, includeSearch: true }}
						activeProps={{ className: "bg-primary/10 text-primary dark:text-foreground" }}
					>
						<PanelsTopLeftIcon className="size-4 shrink-0" />
						Presentations
					</Link>
					<Link
						to="/"
						search={{ shared: true }}
						className="flex min-w-0 items-center gap-2 rounded-lg px-3 py-2 hover:bg-accent"
						activeProps={{ className: "bg-primary/10 text-primary dark:text-foreground" }}
					>
						<UsersIcon className="size-4 shrink-0" />
						Shared with me{" "}
						<span className="ml-auto hidden text-xs tabular-nums text-muted-foreground sm:inline">
							{sharedProjects.length}
						</span>
					</Link>
				</nav>
				{visibleFolders.length > 0 && (
					<ProjectFolderList
						folders={visibleFolders}
						allFolders={foldersById}
						showLocation={hasQuery && !shared}
						presentationCounts={presentationCounts}
						getDropTargetProps={getDropTargetProps}
					/>
				)}

				<div className="lg:mt-auto">
					<ConnectAiAssistantDialog
						trigger={
							<Button variant="ghost" className="gap-2 text-muted-foreground">
								<PlugIcon />
								Connect assistant
							</Button>
						}
					/>
				</div>
			</aside>
			<main className="mx-auto flex w-full min-w-0 max-w-7xl flex-col gap-6 p-4 sm:p-8 xl:px-12">
				<div className="flex flex-wrap items-center justify-between gap-4">
					<h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
						{shared ? "Shared with me" : "Presentations"}
					</h1>
					{!shared && (
						<div className="flex flex-wrap items-center gap-2 [&>button]:h-9 [&>button]:px-3 [&>button]:text-sm">
							<ProjectFolderDialog
								key={`new-folder-${folderId ?? "overview"}`}
								action="create"
								parentId={folderId}
							/>
							<CreatePresentationDialog key={folder?.id ?? "overview"} folderId={folder?.id} />
						</div>
					)}
				</div>
				{folder ? (
					<nav
						aria-label="Presentation folders"
						className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground"
					>
						{ancestors.map(({ id, name }) => (
							<div key={id ?? "overview"} className="flex min-w-0 items-center gap-2">
								<Link
									to="/"
									search={{ folder: id ?? undefined }}
									{...getDropTargetProps(id)}
									className="truncate rounded-sm hover:text-foreground hover:underline data-[drop-active=true]:bg-primary/10 data-[drop-active=true]:text-primary data-[drop-active=true]:ring-2 data-[drop-active=true]:ring-primary"
								>
									{name}
								</Link>
								<ChevronRightIcon aria-hidden="true" className="size-4 shrink-0" />
							</div>
						))}
						<span aria-current="page" className="truncate font-medium text-foreground">
							{folder.name}
						</span>
					</nav>
				) : null}
				{moveError && (
					<ErrorAlert
						title="Could not move presentation"
						description={moveError}
						onDismiss={clearMoveError}
					/>
				)}
				{hasContent ? (
					<div className="flex flex-col gap-2 sm:flex-row sm:items-center">
						<div className="relative w-full sm:max-w-sm">
							<SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
							<Input
								type="search"
								value={query}
								onChange={(event) => setSearch({ folderId: scope, query: event.target.value })}
								placeholder={folder ? "Search folder" : "Search presentations"}
								aria-label="Search presentations"
								className="h-9 bg-card pl-9"
							/>{" "}
						</div>
						<div className="flex w-full items-center gap-2 sm:ml-auto sm:w-auto">
							<Select
								items={sortSelectItems}
								value={sortOption}
								onValueChange={(value) => {
									if (value === "created" || value === "updated" || value === "alphabetical") {
										handleSortOptionChange(value);
									}
								}}
							>
								<SelectTrigger
									className="h-9 flex-1 bg-card sm:w-44"
									aria-label="Sort presentations"
								>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									<SelectGroup>
										{sortSelectItems.map((item) => (
											<SelectItem key={item.value} value={item.value}>
												{item.label}
											</SelectItem>
										))}
									</SelectGroup>
								</SelectContent>
							</Select>
							<ToggleGroup
								value={[view]}
								onValueChange={(value) => {
									const nextView = value[0];
									if (nextView === "grid" || nextView === "table") {
										setView(nextView);
									}
								}}
								variant="outline"
								spacing={0}
								className="[&_button]:size-9"
								aria-label="Presentation view"
							>
								<ToggleGroupItem value="grid" aria-label="Grid view">
									<LayoutGridIcon />
								</ToggleGroupItem>
								<ToggleGroupItem value="table" aria-label="Table view">
									<TablePropertiesIcon />
								</ToggleGroupItem>
							</ToggleGroup>
						</div>
					</div>
				) : null}
				{shared ? null : visibleProjects.length === 0 ? (
					emptyMessage && <p className="text-muted-foreground text-sm">{emptyMessage}</p>
				) : view === "table" ? (
					<ProjectDataTable
						type="owned"
						projects={visibleProjects}
						folders={folders}
						getDragSourceProps={getDragSourceProps}
						onSortingChange={handleTableSortingChange}
						sorting={tableSorting}
					/>
				) : (
					<div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3">
						{visibleProjects.map((project) => (
							<ProjectCard
								key={project.id}
								project={project}
								folders={folders}
								dragProps={getDragSourceProps(project)}
								sortOption={sortOption}
							/>
						))}
					</div>
				)}
				{!shared && (folder || !hasQuery || visibleSharedProjects.length === 0) ? null : (
					<section className="flex flex-col gap-4">
						{!shared && <h2 className="text-lg font-medium">Shared presentations</h2>}
						{visibleSharedProjects.length === 0 ? (
							<p className="text-muted-foreground text-sm">
								{hasQuery ? "No shared presentations match your search" : "No shared presentations"}
							</p>
						) : view === "table" ? (
							<ProjectDataTable
								type="shared"
								projects={visibleSharedProjects}
								onSortingChange={handleTableSortingChange}
								sorting={tableSorting}
							/>
						) : (
							<div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3">
								{visibleSharedProjects.map((project) => (
									<Link
										key={project.projectId}
										to="/presentations/$id"
										params={{ id: project.projectId }}
										className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-lg"
									>
										<Card className="hover:ring-foreground/25 transition-colors cursor-pointer h-full">
											<CardHeader>
												<CardTitle className="text-sm font-medium truncate">
													{project.projectName}
												</CardTitle>
											</CardHeader>
											<CardContent className="space-y-1">
												<ProjectTimestamp
													createdAt={project.projectCreatedAt}
													updatedAt={project.updatedAt}
													sortOption={sortOption}
												/>
												<p className="text-muted-foreground text-xs">
													Shared by {project.ownerName}
												</p>
											</CardContent>
										</Card>
									</Link>
								))}
							</div>
						)}
					</section>
				)}
			</main>
			<footer className="lg:col-span-2 mt-auto px-6 py-4 text-end text-xs text-muted-foreground">
				<a
					className="hover:underline"
					href={
						"https://github.com/alex289/marp-collab/releases/tag/marp-collab%40" +
						__MARP_COLLAB_VERSION__
					}
					target="_blank"
					rel="noopener noreferrer"
				>
					Marp Collab v{__MARP_COLLAB_VERSION__}
				</a>
			</footer>
		</div>
	);
}

function ProjectCard({
	project,
	folders,
	dragProps,
	sortOption,
}: {
	project: OwnedProject & { folderName?: string };
	folders: ProjectFolder[];
	dragProps: ProjectDragSourceProps;
	sortOption: ProjectSortOption;
}) {
	return (
		<Card
			data-project-drag-preview
			className="relative h-full transition-colors hover:ring-foreground/25"
		>
			<Link
				key={project.id}
				to="/presentations/$id"
				params={{ id: project.id }}
				aria-label={`Open ${project.name}`}
				{...dragProps}
				className="absolute inset-0 z-10 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&[draggable=true]:active]:cursor-grabbing"
			/>
			<CardHeader>
				<CardTitle className="truncate text-sm font-medium">{project.name}</CardTitle>
				<CardAction className="relative z-20">
					<ProjectOverviewActions project={project} folders={folders} />
				</CardAction>
			</CardHeader>
			<CardContent>
				{project.folderName && (
					<p className="truncate text-xs text-muted-foreground">{project.folderName}</p>
				)}
				<ProjectTimestamp
					createdAt={project.createdAt}
					updatedAt={project.updatedAt}
					sortOption={sortOption}
				/>
			</CardContent>
		</Card>
	);
}

function ProjectTimestamp({
	createdAt,
	updatedAt,
	sortOption,
}: {
	createdAt: Date;
	updatedAt: Date;
	sortOption: ProjectSortOption;
}) {
	const showUpdatedAt = sortOption === "updated";
	const date = showUpdatedAt ? updatedAt : createdAt;

	return (
		<p className="text-muted-foreground text-xs tabular-nums">
			{showUpdatedAt ? "Updated" : "Created"} {formatProjectDate(date)}
		</p>
	);
}
