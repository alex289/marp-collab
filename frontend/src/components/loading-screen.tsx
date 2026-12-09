import { Loader2Icon } from "lucide-react";

export function LoadingScreen() {
	return (
		<div className="flex items-center justify-center min-h-screen">
			<div className="text-center">
				<Loader2Icon className="animate-spin mx-auto mb-4 text-muted-foreground" size={32} />
				<div className="text-sm text-muted-foreground">Loading</div>
			</div>
		</div>
	);
}
