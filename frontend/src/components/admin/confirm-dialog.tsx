import { useState, type ReactElement, type ReactNode } from "react";
import ErrorAlert from "@/components/alerts/error-alert";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "@/components/ui/dialog";

type ConfirmDialogProps = {
	trigger: ReactElement;
	title: string;
	description: ReactNode;
	confirmLabel: string;
	destructive?: boolean;
	error: string | null;
	isSubmitting: boolean;
	onOpen: () => void;
	/** Resolves to true when the dialog should close. */
	onConfirm: () => Promise<boolean>;
};

export function ConfirmDialog({
	trigger,
	title,
	description,
	confirmLabel,
	destructive = false,
	error,
	isSubmitting,
	onOpen,
	onConfirm,
}: ConfirmDialogProps) {
	const [open, setOpen] = useState(false);

	function handleOpenChange(next: boolean) {
		if (isSubmitting) {
			return;
		}
		setOpen(next);
		if (next) {
			onOpen();
		}
	}

	async function handleConfirm() {
		if (await onConfirm()) {
			setOpen(false);
		}
	}

	return (
		<Dialog open={open} onOpenChange={handleOpenChange}>
			<DialogTrigger render={trigger} />
			<DialogContent className="sm:max-w-md">
				<DialogHeader>
					<DialogTitle>{title}</DialogTitle>
					<DialogDescription>{description}</DialogDescription>
				</DialogHeader>
				{error && <ErrorAlert title="The change could not be made" description={error} />}
				<DialogFooter>
					<DialogClose
						render={
							<Button type="button" variant="outline" disabled={isSubmitting}>
								Cancel
							</Button>
						}
					/>
					<Button
						type="button"
						variant={destructive ? "destructive" : "default"}
						disabled={isSubmitting}
						aria-busy={isSubmitting}
						onClick={() => void handleConfirm()}
					>
						{confirmLabel}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
