import { useCallback, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { FileDownIcon, Loader2Icon, PresentationIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { API_URL } from "@/lib/config";
import { getSecondaryScreen } from "@/lib/screen-management";
import { useProject } from "@/lib/project";

type PresentationActionsProps = {
	projectId: string;
	selectedFileId: string | null;
	fileLabel: string | null;
};

export const PresentationActions = ({
	projectId,
	selectedFileId,
	fileLabel,
}: PresentationActionsProps) => {
	const navigate = useNavigate();
	const [isExportingPdf, setIsExportingPdf] = useState(false);
	const { project } = useProject(projectId);
	const projectName = project?.name;

	const handleStartPresentation = useCallback(async () => {
		const secondaryScreen = await getSecondaryScreen();

		if (secondaryScreen) {
			const viewerPath = `/presentations/${projectId}?mode=viewer&fullscreen=true${selectedFileId ? `&file=${encodeURIComponent(selectedFileId)}` : ""}`;
			window.open(
				viewerPath,
				"_blank",
				`left=${secondaryScreen.left},top=${secondaryScreen.top},width=${secondaryScreen.width},height=${secondaryScreen.height}`,
			);
		}

		void navigate({
			to: "/presentations/$id",
			params: { id: projectId },
			search: { mode: "present", file: selectedFileId ?? undefined },
		});
	}, [navigate, projectId, selectedFileId]);

	const handleExportPdf = useCallback(async () => {
		if (!selectedFileId || isExportingPdf) {
			return;
		}
		setIsExportingPdf(true);
		try {
			const response = await fetch(
				`${API_URL}/projects/${projectId}/export/pdf/${encodeURIComponent(selectedFileId)}`,
			);
			if (!response.ok) {
				const data = (await response.json().catch(() => null)) as { error?: string } | null;
				throw new Error(data?.error || `Could not export PDF (${response.status})`);
			}

			const blob = await response.blob();
			const url = URL.createObjectURL(blob);

			const link = document.createElement("a");
			link.href = url;
			link.download = projectName ? `${projectName}.pdf` : "presentation.pdf";
			document.body.append(link);
			link.click();
			link.remove();
			URL.revokeObjectURL(url);
		} catch (error) {
			toast.error(error instanceof Error ? error.message : "Could not export PDF");
		} finally {
			setIsExportingPdf(false);
		}
	}, [projectId, selectedFileId, isExportingPdf, projectName]);

	return (
		<>
			<Button
				variant="outline"
				size="lg"
				className="h-8 gap-2 px-2 sm:h-9 sm:px-3 sm:text-[13px]"
				disabled={!fileLabel || isExportingPdf}
				onClick={() => void handleExportPdf()}
			>
				{isExportingPdf ? <Loader2Icon className="animate-spin" /> : <FileDownIcon />}
				<span className="max-sm:sr-only">PDF</span>
			</Button>
			<Button
				size="lg"
				className="h-8 gap-2 px-3 sm:h-9 sm:text-[13px]"
				disabled={!fileLabel}
				onClick={() => void handleStartPresentation()}
			>
				<PresentationIcon />
				Present
			</Button>
		</>
	);
};
