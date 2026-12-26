import { LoadingScreen } from "@/components/loading-screen";
import { ThemeProvider } from "@/components/theme-provider";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useAuthSync } from "@/hooks/use-auth-sync";
import { useHealthCheck } from "@/hooks/use-health-check";
import useIsUserOffline from "@/hooks/use-is-user-offline";
import { authClient } from "@/lib/auth-client";
import {
	HeadContent,
	Outlet,
	createRootRoute,
	redirect,
	useRouterState,
	type ErrorComponentProps,
} from "@tanstack/react-router";
import { HomeIcon, ServerCrashIcon, WifiOffIcon } from "lucide-react";

type Session = typeof authClient.$Infer.Session;

let lastSession: Session | null = null;

/** Every navigation checks the session, so a failed request must not end one that was valid. */
async function loadSession(): Promise<Session | null> {
	try {
		const { data, error } = await authClient.getSession();
		if (!error || error.status === 401 || error.status === 403) {
			lastSession = data;
		}
	} catch (error) {
		if (!lastSession) {
			throw error;
		}
	}
	return lastSession;
}

export const Route = createRootRoute({
	head: () => ({
		meta: [{ title: "Marp Collab" }],
	}),
	beforeLoad: async ({ location }) => {
		const session = await loadSession();

		if (!session && location.pathname !== "/login") {
			throw redirect({
				href: location.pathname === "/consent" ? `/login${location.searchStr}` : "/login",
			});
		}

		if (
			session &&
			location.pathname === "/login" &&
			!new URLSearchParams(location.searchStr).has("sig")
		) {
			throw redirect({ to: "/" });
		}

		return { session };
	},
	component: RootWrapper,
	pendingComponent: () => <LoadingScreen />,
	notFoundComponent: () => (
		<div className="flex min-h-svh items-center justify-center p-6">
			<div className="text-center">
				<h1 className="text-2xl font-medium">Page not found</h1>
				<p className="mt-2 text-sm text-muted-foreground">
					The page you are looking for does not exist
				</p>
				<Button className="mt-6 px-4" size="lg" onClick={() => (window.location.href = "/")}>
					<HomeIcon />
					Back to presentations
				</Button>
			</div>
		</div>
	),
	errorComponent: ({ error }: ErrorComponentProps) => (
		<div className="flex min-h-svh items-center justify-center p-6">
			<div className="text-center">
				<h1 className="text-2xl font-medium">Something went wrong</h1>
				<p className="mt-2 mx-auto max-w-md text-sm text-muted-foreground">
					{error instanceof Error ? error.message : "An unexpected error occurred"}
				</p>
				<Button className="mt-6 px-4" size="lg" onClick={() => (window.location.href = "/")}>
					<HomeIcon />
					Back to presentations
				</Button>
			</div>
		</div>
	),
});

function RootWrapper() {
	return (
		<>
			<HeadContent />
			<ThemeProvider defaultTheme="system" storageKey="marp-collab-theme">
				<TooltipProvider>
					<RootComponent />
				</TooltipProvider>
				<Toaster />
			</ThemeProvider>
		</>
	);
}

function RootComponent() {
	const isUserOffline = useIsUserOffline();
	const { isBackendUnreachable, isBackendUnhealthy } = useHealthCheck();
	const view = useRouterState({
		select: ({ location }) => {
			const { mode } = location.search as { mode?: unknown };
			if (mode === "present" || mode === "viewer") {
				return "presentation";
			}
			return location.pathname.startsWith("/presentations/") ? "editor" : "page";
		},
	});

	useAuthSync();

	const problem = isUserOffline
		? {
				icon: WifiOffIcon,
				title: "You are offline",
				description: "Check your internet connection and try again",
			}
		: isBackendUnreachable || isBackendUnhealthy
			? {
					icon: ServerCrashIcon,
					title: "Server unavailable",
					description: isBackendUnreachable
						? "The server is currently unreachable. Check your connection and try again."
						: "The server is currently experiencing issues. Try again later.",
				}
			: null;

	if (problem && view === "page") {
		return (
			<div className="flex items-center justify-center min-h-screen p-6">
				<div className="text-center">
					<problem.icon className="mx-auto mb-4 text-muted-foreground" size={48} />
					<h1 className="text-xl font-medium">{problem.title}</h1>
					<p className="text-sm text-balance max-w-md mx-auto mt-2 text-muted-foreground">
						{problem.description}
					</p>
				</div>
			</div>
		);
	}

	return (
		<>
			{/* Unmounting the editor would discard unsent edits and the undo history. */}
			<Outlet />
			{problem && view === "editor" && (
				<div
					role="status"
					className="pointer-events-none fixed inset-x-0 bottom-12 z-50 flex justify-center px-4"
				>
					<span className="inline-flex items-center gap-2 rounded-md border border-border bg-background px-3 py-2 text-sm shadow-md">
						<problem.icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
						{problem.title}. Reconnecting…
					</span>
				</div>
			)}
		</>
	);
}
