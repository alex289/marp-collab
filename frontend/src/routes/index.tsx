import { PresentationCover } from "@/components/presentation-cover";
import ErrorAlert from "@/components/alerts/error-alert";
import { AiBadgeIcon, ConnectAiAssistantDialog } from "@/components/dialog/connect-ai-assistant";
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
	ArrowRightIcon,
	ChevronRightIcon,
	LayoutGridIcon,
	TablePropertiesIcon,
	XIcon,
} from "lucide-react";
import { useState } from "react";
import useSWR from "swr";

export const Route = createFileRoute("/")({
	validateSearch: (search): { folder?: string } => ({
		folder: typeof search.folder === "string" ? search.folder : undefined,
	}),
	component: RootComponent,
});

type ProjectView = "grid" | "table";

const AI_CALLOUT_DISMISSED_STORAGE_KEY = "marp-collab:ai-callout-dismissed";

function readAiCalloutDismissed() {
	try {
		return localStorage.getItem(AI_CALLOUT_DISMISSED_STORAGE_KEY) === "true";
	} catch {
		return false;
	}
}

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
	const { folder: requestedFolderId } = Route.useSearch();
	const [search, setSearch] = useState<{ folderId?: string; query: string }>({ query: "" });
	const [sortOption, setSortOption] = useState<ProjectSortOption>("created");
	const [tableSorting, setTableSorting] = useState<SortingState>(tableSortingByOption.created);
	const [view, setView] = useState<ProjectView>("grid");
	const [aiCalloutDismissed, setAiCalloutDismissed] = useState(readAiCalloutDismissed);
	const { data, isLoading } = useSWR<ProjectListResponse>(PROJECT_LIST_URL, fetcher);

	const projects = data?.projects ?? [];
	const sharedProjects = data?.sharedProjects ?? [];
	const folders = data?.folders ?? [];
	const foldersById = new Map(folders.map((folder) => [folder.id, folder]));
	const folder = requestedFolderId ? foldersById.get(requestedFolderId) : undefined;
	const folderId = folder?.id ?? null;
	const folderPath = folder ? getFolderPath(folder.id, foldersById) : [];
	const ancestors = [{ id: null, name: "All presentations" }, ...folderPath.slice(0, -1)];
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
	const hasContent = projects.length > 0 || sharedProjects.length > 0 || folders.length > 0;
	let emptyMessage: string | undefined;
	if (hasQuery && visibleFolders.length === 0) {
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
	const dismissAiCallout = () => {
		setAiCalloutDismissed(true);
		try {
			localStorage.setItem(AI_CALLOUT_DISMISSED_STORAGE_KEY, "true");
		} catch {
			// The callout simply reappears on the next visit.
		}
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
		<div className="flex min-h-svh flex-col bg-background text-foreground">
			<Navbar />
			<div className="mx-auto flex w-full max-w-6xl flex-col gap-8 p-6">
				<section className="flex flex-col gap-4">
					<div className="flex flex-wrap items-center justify-between gap-4">
						<h1 className="text-2xl font-medium">Presentations</h1>
						<div className="flex flex-wrap items-center gap-2">
							{!folder && aiCalloutDismissed ? <ConnectAiAssistantDialog /> : null}
							<ProjectFolderDialog
								key={`new-folder-${folderId ?? "overview"}`}
								action="create"
								parentId={folderId}
							/>
							<CreatePresentationDialog key={folder?.id ?? "overview"} folderId={folder?.id} />
						</div>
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
					) : aiCalloutDismissed ? null : (
						<AiAssistantCallout onDismiss={dismissAiCallout} />
					)}
					{moveError && (
						<ErrorAlert
							title="Could not move presentation"
							description={moveError}
							onDismiss={clearMoveError}
						/>
					)}
					{hasContent ? (
						<div className="flex flex-col gap-2 sm:flex-row sm:items-center">
							<Input
								type="search"
								value={query}
								onChange={(event) => setSearch({ folderId: folder?.id, query: event.target.value })}
								placeholder={folder ? "Search folder" : "Search presentations"}
								aria-label="Search presentations"
								className="sm:max-w-sm"
							/>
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
									value={[view]}
									onValueChange={(value) => {
										const nextView = value[0];
										if (nextView === "grid" || nextView === "table") {
											setView(nextView);
										}
									}}
									variant="outline"
									spacing={0}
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
					{visibleFolders.length > 0 && (
						<ProjectFolderList
							folders={visibleFolders}
							allFolders={foldersById}
							showLocation={hasQuery}
							presentationCounts={presentationCounts}
							getDropTargetProps={getDropTargetProps}
						/>
					)}
					{visibleProjects.length === 0 ? (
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
						<div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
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
				</section>

				{folder || sharedProjects.length === 0 ? null : (
					<section className="flex flex-col gap-4">
						<div className="flex items-center justify-between">
							<h2 className="text-lg font-medium">Shared presentations</h2>
						</div>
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
							<div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
								{visibleSharedProjects.map((project) => (
									<Link
										key={project.projectId}
										to="/presentations/$id"
										params={{ id: project.projectId }}
										className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-lg"
									>
										<Card className="hover:ring-foreground/25 transition-colors cursor-pointer h-full">
											<PresentationCover projectId={project.projectId} />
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
			</div>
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
	);
}

function AiAssistantCallout({ onDismiss }: { onDismiss: () => void }) {
	return (
		<div className="flex flex-col gap-3 rounded-lg bg-card p-4 ring-1 ring-foreground/10 sm:flex-row sm:items-center">
			<AiBadgeIcon />
			<div className="flex min-w-0 flex-1 flex-col gap-1">
				<p className="text-sm font-medium">Edit decks from your AI assistant</p>
				<p className="text-xs text-muted-foreground">
					Connect Claude Code, Codex or any MCP client to Marp Collab to write presentations, edit
					slides live and sync them with Git
				</p>
			</div>
			<div className="flex shrink-0 items-center gap-2 self-start sm:self-center">
				<ConnectAiAssistantDialog
					trigger={
						<Button variant="outline">
							Connect assistant
							<ArrowRightIcon data-icon="inline-end" />
						</Button>
					}
				/>
				<Button
					type="button"
					variant="ghost"
					size="icon-sm"
					aria-label="Dismiss"
					onClick={onDismiss}
				>
					<XIcon />
				</Button>
			</div>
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
			<PresentationCover projectId={project.id} />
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
