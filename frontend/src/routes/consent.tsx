import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import useSWR from "swr";
import { authClient } from "@/lib/auth-client";
import { fetcher } from "@/lib/fetcher";
import { API_URL } from "@/lib/config";
import { LoadingScreen } from "@/components/loading-screen";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardHeader,
	CardTitle,
	CardDescription,
	CardContent,
	CardFooter,
} from "@/components/ui/card";
import { Alert, AlertTitle } from "@/components/ui/alert";

export const Route = createFileRoute("/consent")({ component: ConsentRoute });

type ConsentDetails = { name: string; redirectHost: string; scopes: string[]; oauthQuery: string };
const permissions: Record<string, string> = {
	"presentations:read":
		"Read, check and visually preview presentation files in projects you can access.",
	"presentations:write":
		"Create, rename and delete projects you own; create, edit, move and delete files and folders, and sync with Git, in projects where you have write access.",
	offline_access: "Keep access until the connection expires or its authorization is revoked.",
};

function ConsentRoute() {
	const { data, error, isLoading } = useSWR<ConsentDetails>(
		`${API_URL}/mcp/consent${window.location.search}`,
		fetcher,
	);
	const [pending, setPending] = useState(false);
	const [submitError, setSubmitError] = useState<string>();
	async function decide(accept: boolean) {
		if (!data) {
			return;
		}
		setPending(true);
		setSubmitError(undefined);
		try {
			const response = await authClient.oauth2.consent({ accept, oauth_query: data.oauthQuery });
			if (response.error) {
				throw new Error(response.error.message ?? "Authorization failed.");
			}
			// Keep the form locked until the OAuth redirect navigates away.
		} catch (error) {
			setSubmitError(error instanceof Error ? error.message : "Authorization failed.");
			setPending(false);
		}
	}
	if (isLoading) {
		return <LoadingScreen />;
	}
	return (
		<main className="flex min-h-svh items-center justify-center bg-background p-6">
			<Card className="w-full max-w-lg gap-6 py-6">
				<CardHeader className="px-6">
					<CardTitle>Connect to Marp Collab</CardTitle>
					<CardDescription>
						{data
							? `${data.name} is requesting access to your presentations.`
							: "This connection could not be authorized."}
					</CardDescription>
				</CardHeader>
				<CardContent className="flex flex-col gap-4 px-6">
					{error || submitError ? (
						<Alert variant="destructive">
							<AlertTitle>
								{submitError ?? "Invalid or expired request. Reconnect from your AI client."}
							</AlertTitle>
						</Alert>
					) : null}
					{data ? (
						<>
							<p className="text-sm text-muted-foreground">
								Return address:{" "}
								<strong className="font-mono font-medium break-all text-foreground">
									{data.redirectHost}
								</strong>
								. Client names are supplied by the requesting app.
							</p>
							<ul className="flex list-disc flex-col gap-2 pl-4 text-sm">
								{data.scopes.map((scope) => (
									<li key={scope}>{permissions[scope] ?? scope}</li>
								))}
							</ul>
							<p className="text-xs text-muted-foreground">
								Access covers all your owned and shared projects, subject to your current project
								permissions.
							</p>
						</>
					) : null}
				</CardContent>
				<CardFooter className="justify-end gap-2 px-6">
					<Button variant="outline" disabled={!data || pending} onClick={() => decide(false)}>
						Deny
					</Button>
					<Button disabled={!data || pending} onClick={() => decide(true)}>
						{pending ? "Connecting…" : "Allow access"}
					</Button>
				</CardFooter>
			</Card>
		</main>
	);
}
