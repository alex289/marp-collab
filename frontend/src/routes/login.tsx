import { useCallback, useEffect, useRef, useState } from "react";
import { createFileRoute, useLocation } from "@tanstack/react-router";
import { LogIn } from "lucide-react";
import { authClient } from "@/lib/auth-client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { API_URL } from "@/lib/config";
import { fetcher } from "@/lib/fetcher";
import { callbackErrorDescription, withoutCallbackError } from "@/lib/login-error";
import useSWR from "swr";
import { LoadingScreen } from "@/components/loading-screen";
import ErrorAlert from "@/components/alerts/error-alert";

export const Route = createFileRoute("/login")({
	component: LoginRoute,
});

type Provider = { name: string; id: string };

function LoginRoute() {
	const { data, error, isLoading } = useSWR<{ providers: Provider[] }>(
		`${API_URL}/auth-providers`,
		fetcher,
	);

	const { searchStr } = useLocation();
	const search = new URLSearchParams(searchStr);
	const callbackError = search.get("error");
	const skipAutoSignIn = search.get("autoSignIn") === "false" || callbackError !== null;
	const autoSignInStarted = useRef(false);
	const [signInError, setSignInError] = useState<string | null>(null);
	const [isSigningIn, setIsSigningIn] = useState(false);
	const providers = Array.isArray(data?.providers) ? data.providers : [];

	const singleProviderId = providers.length === 1 ? providers[0].id : undefined;

	const handleSignIn = useCallback(
		async (providerId: string) => {
			setSignInError(null);
			setIsSigningIn(true);
			try {
				const result = await authClient.signIn.social({
					provider: providerId,
					callbackURL: "/",
					errorCallbackURL: `/login${withoutCallbackError(searchStr)}`,
				});
				if (result.error) {
					throw new Error(result.error.message || "Please try again.");
				}
			} catch (cause) {
				setSignInError(cause instanceof Error ? cause.message : "Please try again.");
				setIsSigningIn(false);
			}
		},
		[searchStr],
	);

	useEffect(() => {
		if (!singleProviderId || error || skipAutoSignIn || autoSignInStarted.current) {
			return;
		}
		autoSignInStarted.current = true;
		void handleSignIn(singleProviderId);
	}, [singleProviderId, error, skipAutoSignIn, handleSignIn]);

	if (isSigningIn || (!error && (isLoading || !data))) {
		return <LoadingScreen />;
	}

	const lastLoginMethod = authClient.getLastUsedLoginMethod();

	return (
		<div className="flex min-h-svh items-center justify-center bg-background p-6">
			<Card className="w-full max-w-sm gap-6 p-8">
				<div className="flex flex-col items-center gap-2 text-center">
					<img src="/logo.svg" alt="Marp Collab" className="mb-2 size-16" />
					<h1 className="text-2xl leading-8 font-semibold tracking-[-0.02em]">Marp Collab</h1>
					<p className="text-sm text-muted-foreground">Sign in to continue</p>
				</div>

				<div className="flex flex-col gap-3">
					{(signInError || callbackError !== null) && (
						<ErrorAlert
							title="Unable to sign in"
							description={signInError ?? callbackErrorDescription(callbackError)}
						/>
					)}
					{error ? (
						<ErrorAlert
							title="Error loading authentication providers"
							description={error?.message}
						/>
					) : providers.length === 0 ? (
						<ErrorAlert title="No authentication providers configured. Contact your administrator." />
					) : (
						providers.map((provider) => (
							<Button
								key={provider.id}
								className="h-auto min-h-12 w-full py-2"
								size="lg"
								onClick={() => handleSignIn(provider.id)}
							>
								<LogIn />
								<span className="wrap-anywhere whitespace-normal">
									Sign in with {provider.name}
								</span>
								{provider.id === lastLoginMethod && <Badge variant="secondary">Last used</Badge>}
							</Button>
						))
					)}
				</div>
			</Card>
		</div>
	);
}
