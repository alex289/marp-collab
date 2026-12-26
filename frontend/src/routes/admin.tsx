import { useState, type ReactNode } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import {
	ArrowLeftIcon,
	HomeIcon,
	Loader2Icon,
	PresentationIcon,
	SearchXIcon,
	UsersRoundIcon,
} from "lucide-react";
import { AdminOverview } from "@/components/admin/overview";
import { AdminProjectsTable } from "@/components/admin/projects-table";
import { AdminUsersTable } from "@/components/admin/users-table";
import ErrorAlert from "@/components/alerts/error-alert";
import Navbar from "@/components/navbar";
import { SearchInput } from "@/components/search-input";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { SidebarNavButton, sidebarItemClass } from "@/components/workspace-sidebar";
import { useAdminProjects, useAdminUsers } from "@/lib/admin";
import {
	filterProjects,
	filterUsers,
	type ProjectFilter,
	type UserFilter,
} from "@/lib/admin-overview";
import { cn } from "@/lib/utils";

type AdminView = "users" | "presentations";

export const Route = createFileRoute("/admin")({
	validateSearch: (search): { view?: "presentations" } => ({
		view: search.view === "presentations" ? "presentations" : undefined,
	}),
	head: () => ({ meta: [{ title: "Admin | Marp Collab" }] }),
	component: AdminRoute,
});

const USER_FILTERS: { value: UserFilter; label: string }[] = [
	{ value: "all", label: "All" },
	{ value: "admins", label: "Admins" },
	{ value: "users", label: "Users" },
];

const PROJECT_FILTERS: { value: ProjectFilter; label: string }[] = [
	{ value: "all", label: "All" },
	{ value: "shared", label: "Shared" },
];

function AdminRoute() {
	const { session } = Route.useRouteContext();
	if (session?.user.role !== "admin") {
		return <AccessDenied />;
	}
	return <AdminPanel currentUserId={session.user.id} />;
}

function AccessDenied() {
	return (
		<main className="flex min-h-svh items-center justify-center p-6">
			<div className="text-center">
				<h1 className="text-2xl font-medium">Administrator access required</h1>
				<p className="mt-2 text-sm text-muted-foreground">
					Your account does not have permission to open the admin panel
				</p>
				<Button className="mt-6 px-4" size="lg" nativeButton={false} render={<Link to="/" />}>
					<HomeIcon />
					Back to presentations
				</Button>
			</div>
		</main>
	);
}

function AdminPanel({ currentUserId }: { currentUserId: string }) {
	const { view = "users" } = Route.useSearch();
	const navigate = Route.useNavigate();
	const [query, setQuery] = useState("");
	const [userFilter, setUserFilter] = useState<UserFilter>("all");
	const [projectFilter, setProjectFilter] = useState<ProjectFilter>("all");
	const usersRequest = useAdminUsers();
	const projectsRequest = useAdminProjects();
	const users = usersRequest.data?.users;
	const projects = projectsRequest.data?.projects;
	const visibleUsers = users && filterUsers(users, query, userFilter);
	const visibleProjects = projects && filterProjects(projects, query, projectFilter);

	function showView(next: AdminView) {
		setQuery("");
		void navigate({ search: { view: next === "presentations" ? next : undefined } });
	}

	function clearFilters() {
		setQuery("");
		setUserFilter("all");
		setProjectFilter("all");
	}

	return (
		<div className="min-h-svh bg-card lg:grid lg:grid-cols-[280px_minmax(0,1fr)]">
			<aside className="flex flex-col border-b bg-background lg:sticky lg:top-0 lg:h-svh lg:border-r lg:border-b-0">
				<div className="lg:order-last">
					<Navbar />
				</div>
				<div className="flex min-h-0 flex-1 flex-col gap-3 p-3 lg:gap-5 lg:overflow-auto">
					<Link
						to="/"
						className="hidden items-center gap-2 px-2 pt-2 text-lg font-semibold tracking-tight lg:flex"
					>
						<img src="/logo.svg" alt="" className="size-8" /> Marp Collab
					</Link>
					<nav aria-label="Admin" className="flex gap-1 lg:flex-col">
						<SidebarNavButton
							icon={UsersRoundIcon}
							aria-pressed={view === "users"}
							onClick={() => showView("users")}
						>
							Users
							<CountPill count={users?.length} />
						</SidebarNavButton>
						<SidebarNavButton
							icon={PresentationIcon}
							aria-pressed={view === "presentations"}
							onClick={() => showView("presentations")}
						>
							Presentations
							<CountPill count={projects?.length} />
						</SidebarNavButton>
					</nav>
					<Link to="/" className={cn(sidebarItemClass, "lg:mt-auto")}>
						<ArrowLeftIcon className="size-4 shrink-0" />
						Presentations library
					</Link>
				</div>
			</aside>
			<main className="mx-auto flex w-full max-w-[1600px] min-w-0 flex-col gap-5 p-4 sm:p-6 xl:p-8">
				<AdminOverview
					users={users}
					projects={projects}
					isRefreshing={usersRequest.isValidating || projectsRequest.isValidating}
					onRefresh={() => {
						void usersRequest.mutate();
						void projectsRequest.mutate();
					}}
				/>
				{view === "users" ? (
					<AdminSection
						title="Users"
						total={users?.length}
						visible={visibleUsers?.length}
						query={query}
						onQueryChange={setQuery}
						filters={USER_FILTERS}
						filter={userFilter}
						onFilterChange={setUserFilter}
						onClearFilters={clearFilters}
						request={usersRequest}
					>
						<AdminUsersTable users={visibleUsers ?? []} currentUserId={currentUserId} />
					</AdminSection>
				) : (
					<AdminSection
						title="Presentations"
						total={projects?.length}
						visible={visibleProjects?.length}
						query={query}
						onQueryChange={setQuery}
						filters={PROJECT_FILTERS}
						filter={projectFilter}
						onFilterChange={setProjectFilter}
						onClearFilters={clearFilters}
						request={projectsRequest}
					>
						<AdminProjectsTable projects={visibleProjects ?? []} users={users ?? []} />
					</AdminSection>
				)}
			</main>
		</div>
	);
}

function CountPill({ count }: { count?: number }) {
	return count === undefined ? null : (
		<span className="rounded-full bg-foreground/5 px-1.5 py-0.5 text-[11px] leading-none tabular-nums lg:ml-auto">
			{count}
		</span>
	);
}

function AdminSection<Filter extends string>({
	title,
	total,
	visible,
	query,
	onQueryChange,
	filters,
	filter,
	onFilterChange,
	onClearFilters,
	request: { error, isValidating, mutate },
	children,
}: {
	title: string;
	total?: number;
	visible?: number;
	query: string;
	onQueryChange: (query: string) => void;
	filters: { value: Filter; label: string }[];
	filter: Filter;
	onFilterChange: (filter: Filter) => void;
	onClearFilters: () => void;
	request: { error?: Error; isValidating: boolean; mutate: () => Promise<unknown> };
	children: ReactNode;
}) {
	const noun = title.toLowerCase();
	return (
		<section aria-label={title} className="flex flex-col gap-3">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex items-baseline gap-2">
					<h2 className="text-base font-semibold tracking-tight">{title}</h2>
					{total !== undefined && (
						<span role="status" className="text-xs text-muted-foreground tabular-nums">
							{visible === total ? total : `${visible} of ${total}`}
						</span>
					)}
				</div>
				<div className="flex w-full items-center gap-2 sm:w-auto">
					<SearchInput
						value={query}
						onValueChange={onQueryChange}
						placeholder={`Search ${noun}…`}
						label={`Search ${noun}`}
						className="h-8 min-w-0 flex-1 sm:w-64 sm:flex-none"
					/>
					<ToggleGroup
						value={[filter]}
						onValueChange={(value) => {
							const next = filters.find((option) => option.value === value[0]);
							if (next) {
								onFilterChange(next.value);
							}
						}}
						className="bg-muted p-0.5 [&_button[aria-pressed=true]]:bg-card [&_button[aria-pressed=true]]:shadow-sm"
						aria-label={`Filter ${noun}`}
					>
						{filters.map(({ value, label }) => (
							<ToggleGroupItem key={value} value={value} className="px-3">
								{label}
							</ToggleGroupItem>
						))}
					</ToggleGroup>
				</div>
			</div>
			{error && (
				<div className="flex flex-col items-start gap-2">
					<ErrorAlert title="Could not load the latest data" description={error.message} />
					<Button
						type="button"
						variant="outline"
						disabled={isValidating}
						onClick={() => void mutate()}
					>
						Try again
					</Button>
				</div>
			)}
			{visible === undefined ? (
				!error && (
					<div role="status" className="flex justify-center py-16 text-muted-foreground">
						<Loader2Icon className="size-5 animate-spin" aria-hidden="true" />
						<span className="sr-only">Loading {noun}</span>
					</div>
				)
			) : visible > 0 ? (
				children
			) : (
				<div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-5 py-14 text-center">
					<SearchXIcon className="size-5 text-muted-foreground" aria-hidden="true" />
					<p className="text-sm font-medium">
						{total === 0 ? `No ${noun} yet` : `No ${noun} match your filters`}
					</p>
					{total !== 0 && (
						<Button type="button" variant="outline" onClick={onClearFilters}>
							Clear filters
						</Button>
					)}
				</div>
			)}
		</section>
	);
}
