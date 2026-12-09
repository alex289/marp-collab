import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { AlertTriangleIcon, XIcon } from "lucide-react";

export default function ErrorAlert({
	title,
	description,
	onDismiss,
}: {
	title: string;
	description?: string | undefined;
	onDismiss?: () => void;
}) {
	return (
		<Alert
			variant="destructive"
			className="mt-2 border-destructive/30 bg-destructive/10 text-destructive"
		>
			<AlertTriangleIcon />
			<AlertTitle>{title}</AlertTitle>
			{description && (
				<AlertDescription className="text-foreground text-wrap whitespace-pre-line">
					{description}
				</AlertDescription>
			)}
			{onDismiss && (
				<AlertAction>
					<Button
						type="button"
						variant="ghost"
						size="icon-sm"
						aria-label="Dismiss error"
						onClick={onDismiss}
					>
						<XIcon />
					</Button>
				</AlertAction>
			)}
		</Alert>
	);
}
