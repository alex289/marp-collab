import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "@/components/ui/dialog";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";
import { CheckIcon, CopyIcon, ExternalLinkIcon, PlugIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

const MCP_DOCS_URL = "https://github.com/alex289/marp-collab/blob/main/docs/mcp.md";

type ClientId = "claude-code" | "codex" | "other";

const CLIENT_OPTIONS: { id: ClientId; label: string }[] = [
	{ id: "claude-code", label: "Claude Code" },
	{ id: "codex", label: "Codex" },
	{ id: "other", label: "Other clients" },
];

const CAPABILITIES = [
	"List projects & files",
	"Create, rename & delete projects",
	"Read & edit Markdown/CSS live",
	"Manage files & folders",
	"Upload assets",
	"Check references",
	"Preview slides visually",
	"Pull & push Git",
];

function getMcpUrl() {
	return `${window.location.origin}/mcp`;
}

export function ConnectAiAssistantDialog({
	trigger,
	projectName,
}: {
	trigger?: React.ReactElement;
	projectName?: string | undefined;
}) {
	const [client, setClient] = useState<ClientId>("claude-code");
	const mcpUrl = getMcpUrl();
	const project = projectName ?? "Training";
	const examplePrompts = [
		`Create a ten-slide introduction to Kubernetes in my ${project} project.`,
		`Read the deck in ${project} and tighten every slide to three bullet points.`,
		`Add speaker notes to every slide in ${project} and push the changes to Git.`,
	];

	return (
		<Dialog>
			<DialogTrigger
				render={
					trigger ?? (
						<Button variant="outline" className="max-sm:size-8 max-sm:p-0">
							<PlugIcon />
							<span className="max-sm:sr-only">Connect AI</span>
						</Button>
					)
				}
			/>
			<DialogContent className="max-h-[calc(100svh-2rem)] overflow-y-auto sm:max-w-lg">
				<DialogHeader className="flex-row items-start gap-3">
					<AiBadgeIcon />
					<div className="flex flex-col gap-1">
						<DialogTitle>Connect an AI assistant</DialogTitle>
						<DialogDescription>
							Marp Collab is an MCP server. Connect Claude Code, Codex or any other MCP client to
							create, edit and version your decks live alongside everyone else in the editor.
						</DialogDescription>
					</div>
				</DialogHeader>

				<ol className="flex flex-col gap-4">
					<Step number={1} title="Add the server to your assistant">
						<ToggleGroup
							value={[client]}
							onValueChange={(value) => {
								const next = value[0];
								if (next === "claude-code" || next === "codex" || next === "other") {
									setClient(next);
								}
							}}
							variant="segmented"
							aria-label="AI client"
						>
							{CLIENT_OPTIONS.map((option) => (
								<ToggleGroupItem key={option.id} value={option.id}>
									{option.label}
								</ToggleGroupItem>
							))}
						</ToggleGroup>
						{client === "claude-code" ? (
							<>
								<CopyField
									value={`claude mcp add --transport http marp-collab ${mcpUrl}`}
									label="Claude Code command"
								/>
								<p className="text-muted-foreground">
									Then run <code className="font-mono">/mcp</code> in Claude Code to sign in.
								</p>
							</>
						) : client === "codex" ? (
							<>
								<CopyField
									value={`codex mcp add marp-collab --url ${mcpUrl}`}
									label="Codex command"
								/>
								<p className="text-muted-foreground">
									Codex opens the sign-in right away. Run{" "}
									<code className="font-mono">codex mcp login marp-collab</code> to sign in again
									later.
								</p>
							</>
						) : (
							<>
								<CopyField value={mcpUrl} label="MCP server URL" />
								<p className="text-muted-foreground">
									Add a remote MCP server using the{" "}
									<span className="text-foreground">Streamable HTTP</span> transport with this URL.
								</p>
							</>
						)}
					</Step>

					<Step number={2} title="Sign in and approve access">
						<p className="text-muted-foreground">
							Your assistant opens the usual Marp Collab login. Approve the requested permissions
							and it can work on every presentation you own or that is shared with you.
						</p>
					</Step>

					<Step number={3} title="Ask for what you need">
						<ul className="flex flex-col gap-2">
							{examplePrompts.map((prompt) => (
								<li key={prompt}>
									<ExamplePrompt prompt={prompt} />
								</li>
							))}
						</ul>
					</Step>
				</ol>

				<div className="flex flex-col gap-3 rounded-lg border border-border bg-muted/40 p-3">
					<ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-foreground">
						{CAPABILITIES.map((capability) => (
							<li key={capability} className="flex items-center gap-2">
								<span className="size-1 shrink-0 rounded-full bg-muted-foreground" aria-hidden />
								<span>{capability}</span>
							</li>
						))}
					</ul>
					<p className="text-muted-foreground">
						No API key needed: your assistant writes the Markdown. It cannot change collaborators or
						Git repository settings, and every call is checked against your current permissions.
					</p>
				</div>

				<a
					href={MCP_DOCS_URL}
					target="_blank"
					rel="noopener noreferrer"
					className="inline-flex items-center gap-1 justify-self-start text-muted-foreground underline-offset-3 hover:text-foreground hover:underline"
				>
					Read the MCP documentation
					<ExternalLinkIcon className="size-3" />
				</a>
			</DialogContent>
		</Dialog>
	);
}

export function AiBadgeIcon({ className }: { className?: string }) {
	return (
		<div
			className={cn(
				"flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-muted text-muted-foreground",
				className,
			)}
		>
			<PlugIcon className="size-4" />
		</div>
	);
}

function Step({
	number,
	title,
	children,
}: {
	number: number;
	title: string;
	children: React.ReactNode;
}) {
	return (
		<li className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3">
			<span className="flex size-6 items-center justify-center rounded-full border border-border bg-muted font-mono text-xs font-medium text-foreground tabular-nums">
				{number}
			</span>
			<div className="flex flex-col gap-2">
				<p className="text-sm leading-6 font-medium">{title}</p>
				{children}
			</div>
		</li>
	);
}

async function copyToClipboard(value: string) {
	try {
		await navigator.clipboard.writeText(value);
		return true;
	} catch {
		toast.error("Failed to copy to clipboard");
		return false;
	}
}

function useCopied() {
	const [copied, setCopied] = useState(false);
	const copy = async (value: string) => {
		if (await copyToClipboard(value)) {
			setCopied(true);
			window.setTimeout(() => setCopied(false), 1500);
		}
	};
	return { copied, copy };
}

function CopyField({ value, label }: { value: string; label: string }) {
	const { copied, copy } = useCopied();

	return (
		<div className="flex items-center gap-2 rounded-md border border-border bg-muted/40 py-1 pr-1 pl-3">
			<code className="min-w-0 flex-1 truncate font-mono text-xs" title={value}>
				{value}
			</code>
			<Button
				type="button"
				variant="ghost"
				size="icon-xs"
				aria-label={`Copy ${label}`}
				onClick={() => void copy(value)}
			>
				{copied ? <CheckIcon className="text-status-success" /> : <CopyIcon />}
			</Button>
		</div>
	);
}

function ExamplePrompt({ prompt }: { prompt: string }) {
	const { copied, copy } = useCopied();

	return (
		<button
			type="button"
			onClick={() => void copy(prompt)}
			className="group flex w-full items-start gap-2 rounded-md border border-border bg-background px-3 py-2 text-left text-xs transition-colors duration-150 ease-ui hover:bg-accent/50"
		>
			<span className="flex-1">“{prompt}”</span>
			{copied ? (
				<CheckIcon className="mt-0.5 size-3 shrink-0 text-status-success" />
			) : (
				<CopyIcon className="mt-0.5 size-3 shrink-0 text-muted-foreground opacity-0 transition-opacity duration-150 ease-ui group-hover:opacity-100 group-focus-visible:opacity-100" />
			)}
			<span className="sr-only">Copy prompt</span>
		</button>
	);
}
