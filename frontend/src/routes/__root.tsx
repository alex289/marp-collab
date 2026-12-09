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

export const Route = createRootRoute({
	head: () => ({
		meta: [{ title: "Marp Collab" }],
	}),
	beforeLoad: async ({ location }) => {
		const { data: session } = await authClient.getSession();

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
	const isPresentationMode = useRouterState({
		select: (state) => {
			const search = state.location.search as { mode?: unknown };
			return search.mode === "present" || search.mode === "viewer";
		},
	});

	useAuthSync();

	if (isUserOffline && !isPresentationMode) {
		return (
			<div className="flex items-center justify-center min-h-screen p-6">
				<div className="text-center">
					<WifiOffIcon className="mx-auto mb-4 text-muted-foreground" size={48} />
					<h1 className="text-xl font-medium">You are offline</h1>
					<p className="text-sm text-balance max-w-md mx-auto mt-2 text-muted-foreground">
						Check your internet connection and try again
					</p>
				</div>
			</div>
		);
	}

	if ((isBackendUnreachable || isBackendUnhealthy) && !isPresentationMode) {
		return (
			<div className="flex items-center justify-center min-h-screen p-6">
				<div className="text-center">
					<ServerCrashIcon className="mx-auto mb-4 text-muted-foreground" size={48} />
					<h1 className="text-xl font-medium">Server unavailable</h1>
					<p className="text-sm text-balance max-w-md mx-auto mt-2 text-muted-foreground">
						{isBackendUnreachable
							? "The server is currently unreachable. Check your connection and try again."
							: "The server is currently experiencing issues. Try again later."}
					</p>
				</div>
			</div>
		);
	}

	return <Outlet />;
}
