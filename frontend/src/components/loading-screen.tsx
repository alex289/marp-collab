import { Loader2Icon } from "lucide-react";

export function LoadingScreen() {
	return (
		<div className="flex min-h-svh items-center justify-center bg-background p-6">
			<div className="flex flex-col items-center gap-3 text-center">
				<Loader2Icon className="size-8 animate-spin text-muted-foreground" aria-hidden="true" />
				<div className="text-sm text-muted-foreground">Loading</div>
			</div>
		</div>
	);
}
