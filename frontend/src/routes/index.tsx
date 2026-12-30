import { LibraryFeature, StarButton } from "@/components/library-feature";
import { readLibrary, saveLibrary, type Library } from "@/lib/library";

import { PresentationCover } from "@/components/presentation-cover";
import ErrorAlert from "@/components/alerts/error-alert";
import { ConnectAiAssistantDialog } from "@/components/dialog/connect-ai-assistant";
import { CreatePresentationDialog } from "@/components/dialog/create-presentation";
import { ProjectFolderDialog } from "@/components/dialog/project-folder";
import { LoadingScreen } from "@/components/loading-screen";
import Navbar from "@/components/navbar";
import { ProjectFolderList } from "@/components/project-folder-list";
import { ProjectOverviewActions } from "@/components/project-overview-actions";
import { SearchInput } from "@/components/search-input";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
	Select,
	SelectContent,
	SelectGroup,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { SidebarNavButton } from "@/components/workspace-sidebar";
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
	ChevronRightIcon,
	ShieldUserIcon,
	Presentation,
	Star,
	UsersRound,
	LayoutGridIcon,
	TablePropertiesIcon,
} from "lucide-react";
import { lazy, Suspense, useState } from "react";
import useSWR from "swr";

const ProjectDataTable = lazy(async () => {
	const module = await import("@/components/project-data-table");
	return { default: module.ProjectDataTable };
});

export const Route = createFileRoute("/")({
	validateSearch: (search): { folder?: string } => ({
		folder: typeof search.folder === "string" ? search.folder : undefined,
	}),
	component: RootComponent,
});

const tableSortingByOption: Record<ProjectSortOption, SortingState> = {
	opened: [],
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
	{ value: "opened", label: "Last opened" },
	{ value: "created", label: "Last created" },
	{ value: "updated", label: "Last updated" },
	{ value: "alphabetical", label: "Alphabetical" },
];

function RootComponent() {
	const { folder: requestedFolderId } = Route.useSearch();
	const navigate = Route.useNavigate();
	const [search, setSearch] = useState<{ folderId?: string; query: string }>({ query: "" });
	const { session } = Route.useRouteContext();
	const userId = session?.user.id ?? "";
	const isAdmin = session?.user.role === "admin";
	const [library, setLibrary] = useState(() => readLibrary(userId));
	const { sort: sortOption, view, stars, visits } = library;
	const [tableSorting, setTableSorting] = useState<SortingState>(tableSortingByOption[sortOption]);
	const [filter, setFilter] = useState<"all" | "starred" | "shared">("all");
	function updateLibrary(changes: Partial<Library>) {
		setLibrary((current) => ({ ...current, ...changes }));
		saveLibrary(userId, changes);
	}
	function toggleStar(id: string) {
		updateLibrary({
			stars: stars.includes(id) ? stars.filter((entry) => entry !== id) : [...stars, id],
		});
	}
	const lastVisit = new Map(visits.map((entry) => [entry.id, entry]));

	const { data, isLoading } = useSWR<ProjectListResponse>(PROJECT_LIST_URL, fetcher);

	const projects = data?.projects ?? [];
	const sharedProjects = data?.sharedProjects ?? [];
	const folders = data?.folders ?? [];
	const foldersById = new Map(folders.map((folder) => [folder.id, folder]));
	const folder = requestedFolderId ? foldersById.get(requestedFolderId) : undefined;
	const folderId = folder?.id ?? null;
	const scope = folder ? "all" : filter;
	const folderPath = folder ? getFolderPath(folder.id, foldersById) : [];
	const ancestors = [{ id: null, name: "All presentations" }, ...folderPath.slice(0, -1)];
	const parentFolder = folder ? ancestors[ancestors.length - 1] : undefined;
	const query = search.folderId === folder?.id ? search.query : "";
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
			scope === "all" &&
			(hasQuery
				? !folder || (entry.id !== folderId && foldersInScope.has(entry.id))
				: (entry.parentId ?? null) === folderId) &&
			entry.name.toLocaleLowerCase().includes(normalizedQuery),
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

	const projectsInView =
		scope === "shared"
			? []
			: scope === "starred"
				? projects.filter((project) => stars.includes(project.id))
				: folder
					? projects.filter(
							(project) => project.folderId !== null && foldersInScope.has(project.folderId),
						)
					: hasQuery
						? projects
						: projects.filter((project) => !project.folderId);
	const visibleProjects = filterAndSortProjects(projectsInView, query, sortOption, (project) => ({
		...project,
		opened: lastVisit.get(project.id)?.opened,
	})).map((project) => ({
		...project,
		folderName:
			(hasQuery || scope === "starred") && project.folderId
				? getFolderPath(project.folderId, foldersById)
						.map(({ name }) => name)
						.join(" / ")
				: undefined,
	}));
	const visibleSharedProjects = filterAndSortProjects(
		scope === "starred"
			? sharedProjects.filter((project) => stars.includes(project.projectId))
			: sharedProjects,
		query,
		sortOption,
		(project) => ({
			name: project.projectName,
			opened: lastVisit.get(project.projectId)?.opened,
			createdAt: project.projectCreatedAt,
			updatedAt: project.updatedAt,
		}),
	);
	const hasContent = projects.length > 0 || sharedProjects.length > 0 || folders.length > 0;
	const showShared = !folder && visibleSharedProjects.length > 0;
	const names = new Map([
		...projects.map((project) => [project.id, project.name] as const),
		...sharedProjects.map((project) => [project.projectId, project.projectName] as const),
	]);
	const visit = visits.find((item) => names.has(item.id));
	const featuredId = visit?.id ?? visibleProjects[0]?.id ?? visibleSharedProjects[0]?.projectId;
	const featuredName = featuredId && names.get(featuredId);
	let emptyMessage: string | undefined;
	if (hasQuery && visibleFolders.length === 0 && !showShared) {
		emptyMessage = "No presentations match your search";
	} else if (!hasQuery && folder && visibleFolders.length === 0) {
		emptyMessage = "This folder is empty";
	} else if (scope !== "all" && !showShared) {
		emptyMessage =
			scope === "starred"
				? "Star a presentation to keep it here."
				: "No presentations shared with you yet";
	} else if (!hasContent) {
		emptyMessage = "No presentations yet";
	}
	const handleSortOptionChange = (value: ProjectSortOption) => {
		updateLibrary({ sort: value });
		setTableSorting(tableSortingByOption[value]);
	};
	const handleTableSortingChange: OnChangeFn<SortingState> = (updater) => {
		const nextSorting = typeof updater === "function" ? updater(tableSorting) : updater;
		const nextSortOption = sortOptionByColumn[nextSorting[0]?.id];

		setTableSorting(nextSorting);
		if (nextSortOption) {
			updateLibrary({ sort: nextSortOption });
		}
	};

	if (isLoading) {
		return <LoadingScreen />;
	}

	return (
		<div className="min-h-svh bg-card lg:grid lg:grid-cols-[280px_minmax(0,1fr)]">
			<aside className="flex flex-col border-b bg-background lg:sticky lg:top-0 lg:h-svh lg:border-r lg:border-b-0">
				<div className="lg:order-last">
					<Navbar />
				</div>
				<div className="flex min-h-0 flex-1 flex-col gap-4 p-3 lg:overflow-auto">
					<Link
						to="/"
						onClick={() => {
							setFilter("all");
							setSearch({ query: "" });
						}}
						className="hidden h-8 items-center gap-2 px-3 text-base font-semibold tracking-[-0.01em] lg:flex"
					>
						<img src="/logo.svg" alt="" className="size-6" /> Marp Collab
					</Link>
					<SearchInput
						value={query}
						onValueChange={(value) => setSearch({ folderId: folder?.id, query: value })}
						placeholder={folder ? "Search folder" : "Search presentations"}
						label="Search presentations"
					/>

					<nav aria-label="Library" className="flex gap-1 lg:flex-col">
						{(
							[
								["all", "All presentations", Presentation],
								["starred", "Starred", Star],
								["shared", "Shared with me", UsersRound],
							] as const
						).map(([key, label, Icon]) => (
							<SidebarNavButton
								key={key}
								icon={Icon}
								aria-pressed={!folder && scope === key}
								onClick={() => {
									setFilter(key);
									setSearch({ query: "" });
									if (folder) {
										void navigate({ search: { folder: undefined } });
									}
								}}
							>
								{label}
							</SidebarNavButton>
						))}
					</nav>
					{(folder || visibleFolders.length > 0) && (
						<ProjectFolderList
							folders={visibleFolders}
							allFolders={foldersById}
							currentFolder={folder}
							parentFolder={parentFolder}
							showLocation={hasQuery}
							presentationCounts={presentationCounts}
							getDropTargetProps={getDropTargetProps}
						/>
					)}

					<div className="mt-auto hidden items-center gap-2 lg:flex">
						<ConnectAiAssistantDialog />
						{isAdmin && (
							<Button variant="outline" nativeButton={false} render={<Link to="/admin" />}>
								<ShieldUserIcon />
								Admin
							</Button>
						)}
					</div>
				</div>
			</aside>
			<div className="flex min-w-0 flex-col">
				<main className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-4 sm:p-6 xl:p-8">
					<div className="flex flex-wrap items-center justify-between gap-3">
						<h1 className="text-2xl leading-8 font-semibold tracking-[-0.02em]">Presentations</h1>
						<div className="flex items-center gap-2">
							{!folder && (
								<span className="lg:hidden">
									<ConnectAiAssistantDialog />
								</span>
							)}
							{!folder && isAdmin && (
								<Button
									variant="outline"
									className="max-sm:size-8 max-sm:p-0 lg:hidden"
									nativeButton={false}
									render={<Link to="/admin" />}
								>
									<ShieldUserIcon />
									<span className="max-sm:sr-only">Admin</span>
								</Button>
							)}
							<ProjectFolderDialog
								key={`new-folder-${folderId ?? "overview"}`}
								action="create"
								parentId={folderId}
							/>
							<CreatePresentationDialog key={folder?.id ?? "overview"} folderId={folder?.id} />
						</div>
					</div>
					{!folder && !hasQuery && scope === "all" && featuredId && featuredName && (
						<LibraryFeature id={featuredId} name={featuredName} visit={visit} />
					)}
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
										className="truncate rounded-sm hover:text-foreground hover:underline data-[drop-active=true]:bg-primary-soft data-[drop-active=true]:text-primary-text data-[drop-active=true]:ring-2 data-[drop-active=true]:ring-primary"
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
						<div className="flex flex-col gap-3 sm:flex-row sm:items-center">
							<h2 className="text-base leading-6 font-semibold tracking-[-0.01em]">
								{hasQuery
									? "Search results"
									: scope === "starred"
										? "Starred"
										: folder
											? "In this folder"
											: visibleProjects.length > 0 && (visibleFolders.length > 0 || showShared)
												? "My presentations"
												: "Library"}
							</h2>
							<div className="flex w-full items-center gap-2 sm:ml-auto sm:w-auto">
								<Select
									items={sortSelectItems}
									value={sortOption}
									onValueChange={(value) => {
										if (
											value === "opened" ||
											value === "created" ||
											value === "updated" ||
											value === "alphabetical"
										) {
											handleSortOptionChange(value);
										}
									}}
								>
									<SelectTrigger className="flex-1 sm:w-44" aria-label="Sort presentations">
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
									variant="segmented"
									value={[view]}
									onValueChange={(value) => {
										const nextView = value[0];
										if (nextView === "grid" || nextView === "table") {
											updateLibrary({ view: nextView });
										}
									}}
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
					{visibleProjects.length > 0 &&
						(hasQuery || scope === "starred" || Boolean(folder)) &&
						(visibleFolders.length > 0 || showShared) && (
							<h2 className="text-sm font-medium text-muted-foreground">My presentations</h2>
						)}
					{visibleProjects.length === 0 ? (
						emptyMessage && <p className="text-muted-foreground text-sm">{emptyMessage}</p>
					) : view === "table" ? (
						<Suspense fallback={null}>
							<ProjectDataTable
								type="owned"
								projects={visibleProjects}
								folders={folders}
								getDragSourceProps={getDragSourceProps}
								onSortingChange={handleTableSortingChange}
								sorting={tableSorting}
								stars={stars}
								onStar={toggleStar}
							/>
						</Suspense>
					) : (
						<div className="grid grid-cols-1 gap-4 min-[480px]:grid-cols-2 min-[900px]:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3">
							{visibleProjects.map((project) => (
								<ProjectCard
									key={project.id}
									project={project}
									owned={{ project, folders }}
									dragProps={getDragSourceProps(project)}
									opened={lastVisit.get(project.id)?.opened}
									starred={stars.includes(project.id)}
									onStar={toggleStar}
									sortOption={sortOption}
								/>
							))}
						</div>
					)}
					{showShared && (
						<section className="flex flex-col gap-4">
							<h2 className="text-sm font-medium text-muted-foreground">Shared with me</h2>
							{view === "table" ? (
								<Suspense fallback={null}>
									<ProjectDataTable
										type="shared"
										projects={visibleSharedProjects}
										onSortingChange={handleTableSortingChange}
										sorting={tableSorting}
										stars={stars}
										onStar={toggleStar}
									/>
								</Suspense>
							) : (
								<div className="grid grid-cols-1 gap-4 min-[480px]:grid-cols-2 min-[900px]:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3">
									{visibleSharedProjects.map((project) => (
										<ProjectCard
											key={project.projectId}
											project={{
												id: project.projectId,
												name: project.projectName,
												createdAt: project.projectCreatedAt,
												updatedAt: project.updatedAt,
											}}
											owner={project.ownerName}
											sortOption={sortOption}
											opened={lastVisit.get(project.projectId)?.opened}
											starred={stars.includes(project.projectId)}
											onStar={toggleStar}
										/>
									))}
								</div>
							)}
						</section>
					)}
				</main>
				<footer className="mt-auto px-6 py-4 text-end text-xs text-muted-foreground">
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
		</div>
	);
}

function ProjectCard({
	project,
	owned,
	dragProps,
	sortOption,
	owner,
	opened,
	starred,
	onStar,
}: {
	project: Pick<OwnedProject, "id" | "name" | "createdAt" | "updatedAt"> & { folderName?: string };
	owned?: { project: OwnedProject; folders: ProjectFolder[] };
	dragProps?: ProjectDragSourceProps;
	owner?: string;
	sortOption: ProjectSortOption;
	opened?: number;
	starred: boolean;
	onStar: (id: string) => void;
}) {
	const isOpened = sortOption === "opened" && opened !== undefined;
	const date = isOpened
		? new Date(opened)
		: sortOption === "updated"
			? project.updatedAt
			: project.createdAt;
	return (
		<Card
			data-project-drag-preview
			className="group relative h-full gap-0 rounded-lg py-0 shadow-xs transition-[box-shadow,transform] duration-150 ease-ui hover:shadow-sm hover:ring-foreground/20"
		>
			<Link
				to="/presentations/$id"
				params={{ id: project.id }}
				aria-label={`Open ${project.name}`}
				{...dragProps}
				className="absolute inset-0 z-10 rounded-lg focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none [&[draggable=true]:active]:cursor-grabbing"
			/>
			<PresentationCover projectId={project.id} name={project.name} className="rounded-b-none" />
			{owned && (
				<div className="absolute top-2 right-2 z-20 rounded-md border bg-card/90 p-1 shadow-sm backdrop-blur-xs transition-opacity duration-150 ease-ui pointer-fine:opacity-0 group-focus-within:opacity-100 group-hover:opacity-100">
					<ProjectOverviewActions {...owned} />
				</div>
			)}
			<div className="flex items-center justify-between gap-2 border-t p-3">
				<div className="min-w-0">
					<h3 className="truncate text-sm leading-5 font-medium">{project.name}</h3>
					{project.folderName && (
						<p className="truncate text-xs leading-4 text-muted-foreground">{project.folderName}</p>
					)}
					<p className="truncate text-xs leading-4 text-muted-foreground tabular-nums">
						{owner ? (
							<span>Shared by {owner}</span>
						) : isOpened ? (
							"Opened"
						) : sortOption === "updated" ? (
							"Updated"
						) : (
							"Created"
						)}{" "}
						{owner ? " · " : ""}
						{formatProjectDate(date)}
					</p>
				</div>
				<div className="relative z-20 shrink-0">
					<StarButton name={project.name} starred={starred} onToggle={() => onStar(project.id)} />
				</div>
			</div>
		</Card>
	);
}
