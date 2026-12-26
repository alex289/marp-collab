import type { ReactNode } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { HomeIcon, Loader2Icon, PresentationIcon, UsersRoundIcon } from "lucide-react";
import { AdminProjectsTable } from "@/components/admin/projects-table";
import { AdminUsersTable } from "@/components/admin/users-table";
import ErrorAlert from "@/components/alerts/error-alert";
import Navbar from "@/components/navbar";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAdminProjects, useAdminUsers } from "@/lib/admin";

export const Route = createFileRoute("/admin")({
	head: () => ({ meta: [{ title: "Admin | Marp Collab" }] }),
	component: AdminRoute,
});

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
	const users = useAdminUsers();
	const projects = useAdminProjects();

	return (
		<div className="min-h-svh bg-card">
			<Navbar breadcrumb={{ projectName: "Presentations", fileName: "Admin" }} />
			<main className="mx-auto flex w-full max-w-6xl flex-col gap-5 p-4 sm:p-7 xl:p-9">
				<div>
					<h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Admin</h1>
					<p className="mt-1 text-sm text-muted-foreground">
						Manage users, storage and presentation ownership
					</p>
				</div>
				<Tabs defaultValue="users">
					<TabsList>
						<TabsTrigger value="users">
							<UsersRoundIcon />
							Users
						</TabsTrigger>
						<TabsTrigger value="projects">
							<PresentationIcon />
							Projects
						</TabsTrigger>
					</TabsList>
					<TabsContent value="users">
						<AdminList loadingLabel="Loading users" request={users}>
							{({ users }) => <AdminUsersTable users={users} currentUserId={currentUserId} />}
						</AdminList>
					</TabsContent>
					<TabsContent value="projects">
						<AdminList loadingLabel="Loading projects" request={projects}>
							{({ projects }) => (
								<AdminProjectsTable projects={projects} users={users.data?.users ?? []} />
							)}
						</AdminList>
					</TabsContent>
				</Tabs>
			</main>
		</div>
	);
}

function AdminList<T>({
	request,
	loadingLabel,
	children,
}: {
	request: { data?: T; error?: Error; isValidating: boolean; mutate: () => Promise<unknown> };
	loadingLabel: string;
	children: (data: T) => ReactNode;
}) {
	const { data, error, isValidating, mutate } = request;
	return (
		<div className="flex flex-col gap-3">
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
			{data
				? children(data)
				: !error && (
						<div role="status" className="flex justify-center py-16 text-muted-foreground">
							<Loader2Icon className="size-5 animate-spin" aria-hidden="true" />
							<span className="sr-only">{loadingLabel}</span>
						</div>
					)}
		</div>
	);
}
