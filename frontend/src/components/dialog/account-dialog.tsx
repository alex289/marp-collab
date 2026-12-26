import { useState, type ReactNode } from "react";
import { Meter } from "@base-ui/react/meter";
import { LaptopIcon, PlugIcon, SmartphoneIcon } from "lucide-react";
import { toast } from "sonner";
import useSWR from "swr";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import {
	describeUserAgent,
	formatBytes,
	formatTimeAgo,
	getClientHost,
	type AccountSession,
	type AccountStorage,
	type McpClient,
} from "@/lib/account";
import { API_URL } from "@/lib/config";
import { fetcher } from "@/lib/fetcher";
import { cn } from "@/lib/utils";

const STORAGE_URL = `${API_URL}/account/storage`;
const SESSIONS_URL = `${API_URL}/account/sessions`;
const MCP_CLIENTS_URL = `${API_URL}/account/mcp-clients`;

const STORAGE_WARNING_RATIO = 0.9;

const SCOPE_LABELS: Record<string, string> = {
	"presentations:read": "Read presentations",
	"presentations:write": "Edit presentations",
	offline_access: "Stay connected",
};

const dateTimeFormatter = new Intl.DateTimeFormat(undefined, {
	dateStyle: "medium",
	timeStyle: "short",
});

export function AccountDialog({
	open,
	onOpenChange,
	email,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	email: string;
}) {
	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="max-h-[calc(100svh-2rem)] grid-rows-[auto_minmax(0,1fr)] sm:max-w-lg">
				<DialogHeader>
					<DialogTitle>Account</DialogTitle>
					<DialogDescription className="pr-6 wrap-anywhere">Signed in as {email}</DialogDescription>
				</DialogHeader>
				<div className="-mx-4 flex flex-col gap-6 overflow-y-auto px-4 pb-1">
					<StorageSection />
					<SessionsSection />
					<McpClientsSection />
				</div>
			</DialogContent>
		</Dialog>
	);
}

async function deleteAccountResource(
	url: string,
	messages: { success: string; failure: string },
): Promise<void> {
	try {
		const response = await fetch(url, { method: "DELETE" });
		if (response.ok) {
			toast.success(messages.success);
			return;
		}
		const { error } = (await response.json()) as { error?: string };
		toast.error(messages.failure, { description: error });
	} catch {
		toast.error(messages.failure, { description: "Check your connection and try again." });
	}
}

function StorageSection() {
	const { data, error, mutate } = useSWR<AccountStorage>(STORAGE_URL, fetcher);
	const nearlyFull = data && data.usedBytes >= data.limitBytes * STORAGE_WARNING_RATIO;

	return (
		<Section title="Storage" description="Used by the presentations you own.">
			{data ? (
				<Meter.Root
					value={Math.min(data.usedBytes, data.limitBytes)}
					max={data.limitBytes}
					getAriaValueText={() =>
						`${formatBytes(data.usedBytes)} of ${formatBytes(data.limitBytes)} used`
					}
					aria-label="Storage used"
					className="flex flex-col gap-1.5"
				>
					<Meter.Track className="h-1.5 overflow-hidden rounded-full bg-muted">
						<Meter.Indicator
							className={cn(
								"rounded-full transition-[width] duration-300 ease-ui",
								nearlyFull ? "bg-destructive" : "bg-primary",
							)}
						/>
					</Meter.Track>
					<p className="text-muted-foreground tabular-nums">
						<span className="font-medium text-foreground">{formatBytes(data.usedBytes)}</span> of{" "}
						{formatBytes(data.limitBytes)} used
					</p>
				</Meter.Root>
			) : (
				<SectionPlaceholder failed={Boolean(error)} onRetry={() => void mutate()} />
			)}
		</Section>
	);
}

function SessionsSection() {
	const { data, error, mutate } = useSWR<{ sessions: AccountSession[] }>(SESSIONS_URL, fetcher);
	const [busy, setBusy] = useState(false);
	const hasOtherSessions = data?.sessions.some((session) => !session.isCurrent) ?? false;

	async function revoke(url: string, messages: { success: string; failure: string }) {
		setBusy(true);
		await deleteAccountResource(url, messages);
		try {
			await mutate();
		} finally {
			setBusy(false);
		}
	}

	return (
		<Section
			title="Active sessions"
			description="Browsers signed in to your account."
			action={
				hasOtherSessions ? (
					<Button
						type="button"
						variant="outline"
						size="sm"
						disabled={busy}
						onClick={() =>
							void revoke(SESSIONS_URL, {
								success: "Signed out other sessions",
								failure: "Could not sign out other sessions",
							})
						}
					>
						Sign out other sessions
					</Button>
				) : null
			}
		>
			{data ? (
				<ItemList>
					{data.sessions.map((session) => (
						<SessionItem
							key={session.id}
							session={session}
							disabled={busy}
							onRevoke={() =>
								void revoke(`${SESSIONS_URL}/${encodeURIComponent(session.id)}`, {
									success: "Session revoked",
									failure: "Could not revoke the session",
								})
							}
						/>
					))}
				</ItemList>
			) : (
				<SectionPlaceholder failed={Boolean(error)} onRetry={() => void mutate()} />
			)}
		</Section>
	);
}

function SessionItem({
	session,
	disabled,
	onRevoke,
}: {
	session: AccountSession;
	disabled: boolean;
	onRevoke: () => void;
}) {
	const { label, isMobile } = describeUserAgent(session.userAgent);
	const DeviceIcon = isMobile ? SmartphoneIcon : LaptopIcon;

	return (
		<li className="flex items-center gap-3 p-3">
			<DeviceIcon className="size-4 shrink-0 text-muted-foreground" />
			<div className="min-w-0 flex-1">
				<div className="flex items-center gap-2">
					<span className="truncate font-medium" title={session.userAgent ?? undefined}>
						{label}
					</span>
					{session.isCurrent && <Badge variant="secondary">Current</Badge>}
				</div>
				<p className="wrap-anywhere text-muted-foreground">
					{session.ipAddress ?? "Unknown IP address"}
				</p>
				<p className="text-muted-foreground">
					Signed in <TimeAgo value={session.createdAt} /> · Renewed{" "}
					<TimeAgo value={session.updatedAt} />
				</p>
			</div>
			{!session.isCurrent && (
				<Button
					type="button"
					variant="destructive"
					size="sm"
					disabled={disabled}
					aria-label={`Revoke session ${label}`}
					onClick={onRevoke}
				>
					Revoke
				</Button>
			)}
		</li>
	);
}

function McpClientsSection() {
	const { data, error, mutate } = useSWR<{ clients: McpClient[] }>(MCP_CLIENTS_URL, fetcher);

	async function revoke(client: McpClient) {
		await deleteAccountResource(`${MCP_CLIENTS_URL}/${encodeURIComponent(client.clientId)}`, {
			success: `Revoked access for ${getClientName(client)}`,
			failure: `Could not revoke access for ${getClientName(client)}`,
		});
		await mutate();
	}

	return (
		<Section
			title="Connected AI assistants"
			description="MCP clients that can work on your presentations."
		>
			{!data ? (
				<SectionPlaceholder failed={Boolean(error)} onRetry={() => void mutate()} />
			) : data.clients.length === 0 ? (
				<div className="flex flex-col items-center gap-1 rounded-lg border border-dashed p-5 text-center">
					<PlugIcon className="size-4 text-muted-foreground" />
					<p className="font-medium">No AI assistants connected</p>
					<p className="text-muted-foreground">
						Use Connect AI in your presentation library to add one.
					</p>
				</div>
			) : (
				<ItemList>
					{data.clients.map((client) => (
						<McpClientItem key={client.clientId} client={client} onRevoke={() => revoke(client)} />
					))}
				</ItemList>
			)}
		</Section>
	);
}

function getClientName(client: McpClient): string {
	return client.name ?? "AI client";
}

function McpClientItem({ client, onRevoke }: { client: McpClient; onRevoke: () => Promise<void> }) {
	const [confirming, setConfirming] = useState(false);
	const [revoking, setRevoking] = useState(false);
	const name = getClientName(client);
	const host = getClientHost(client);

	async function confirmRevoke() {
		setRevoking(true);
		try {
			await onRevoke();
		} finally {
			setRevoking(false);
			setConfirming(false);
		}
	}

	return (
		<li className="flex flex-col gap-3 p-3">
			<div className="flex items-center gap-3">
				<PlugIcon className="size-4 shrink-0 text-muted-foreground" />
				<div className="min-w-0 flex-1">
					<p className="truncate font-medium" title={name}>
						{name}
					</p>
					{host && (
						<p className="truncate text-muted-foreground" title={client.uri ?? client.clientId}>
							{host}
						</p>
					)}
					<p className="text-muted-foreground">
						Connected <TimeAgo value={client.createdAt} /> · Renewed{" "}
						<TimeAgo value={client.updatedAt} />
					</p>
					<div className="mt-1.5 flex flex-wrap gap-1">
						{client.scopes.map((scope) => (
							<Badge key={scope} variant="outline">
								{SCOPE_LABELS[scope] ?? scope}
							</Badge>
						))}
					</div>
				</div>
				{!confirming && (
					<Button
						type="button"
						variant="destructive"
						size="sm"
						aria-label={`Revoke access for ${name}`}
						onClick={() => setConfirming(true)}
					>
						Revoke
					</Button>
				)}
			</div>
			{confirming && (
				<div
					role="group"
					aria-label={`Confirm revoking access for ${name}`}
					className="flex flex-wrap items-center justify-end gap-2 rounded-md bg-muted/50 p-2"
				>
					<p className="w-full sm:w-auto sm:min-w-40 sm:flex-1">
						It loses access immediately and has to be authorized again.
					</p>
					<Button
						type="button"
						variant="outline"
						size="sm"
						autoFocus
						disabled={revoking}
						onClick={() => setConfirming(false)}
					>
						Cancel
					</Button>
					<Button
						type="button"
						variant="destructive"
						size="sm"
						disabled={revoking}
						onClick={() => void confirmRevoke()}
					>
						{revoking ? "Revoking…" : "Revoke access"}
					</Button>
				</div>
			)}
		</li>
	);
}

function Section({
	title,
	description,
	action,
	children,
}: {
	title: string;
	description: string;
	action?: ReactNode;
	children: ReactNode;
}) {
	return (
		<section aria-label={title} className="flex flex-col gap-2">
			<div className="flex items-end justify-between gap-3">
				<div>
					<h3 className="font-medium">{title}</h3>
					<p className="text-muted-foreground">{description}</p>
				</div>
				{action}
			</div>
			{children}
		</section>
	);
}

function ItemList({ children }: { children: ReactNode }) {
	return <ul className="divide-y rounded-lg border">{children}</ul>;
}

function SectionPlaceholder({ failed, onRetry }: { failed: boolean; onRetry: () => void }) {
	if (!failed) {
		return (
			<div role="status" className="h-12 animate-pulse rounded-lg bg-muted">
				<span className="sr-only">Loading…</span>
			</div>
		);
	}
	return (
		<div
			role="alert"
			className="flex items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-destructive"
		>
			Could not load this section.
			<Button type="button" variant="outline" size="sm" onClick={onRetry}>
				Retry
			</Button>
		</div>
	);
}

function TimeAgo({ value }: { value: string }) {
	return (
		<time dateTime={value} title={dateTimeFormatter.format(new Date(value))}>
			{formatTimeAgo(value)}
		</time>
	);
}
