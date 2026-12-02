import { PROJECT_LIST_URL, useProjectListMutation } from "@/lib/project-folders";
import type { OwnedProject } from "@/lib/types";
import { useRef, useState, type DragEvent, type DragEventHandler } from "react";

const PROJECT_DRAG_TYPE = "application/x-marp-collab-project";

export type ProjectDragSourceProps = {
	draggable?: boolean;
	onDragStart?: DragEventHandler<HTMLElement>;
	onDragEnd?: DragEventHandler<HTMLElement>;
};

export type ProjectDropTargetProps = {
	"data-drop-active": boolean;
	onDragOver: DragEventHandler<HTMLElement>;
	onDragLeave: DragEventHandler<HTMLElement>;
	onDrop: DragEventHandler<HTMLElement>;
};

export function useProjectFolderDrag(
	projects: OwnedProject[],
	destinations: readonly (string | null)[],
) {
	const draggedProjectId = useRef<string | null>(null);
	const [dropTarget, setDropTarget] = useState<string | null>();
	const { submit, error, clearError, isSubmitting } = useProjectListMutation();

	function clearDrag() {
		draggedProjectId.current = null;
		setDropTarget(undefined);
	}

	function getDragSourceProps(project: OwnedProject): ProjectDragSourceProps {
		if (isSubmitting || !destinations.some((id) => id !== project.folderId)) {
			return {};
		}

		return {
			draggable: true,
			onDragStart(event) {
				draggedProjectId.current = project.id;
				event.dataTransfer.effectAllowed = "all";
				event.dataTransfer.setData(PROJECT_DRAG_TYPE, project.id);

				const card = event.currentTarget.closest<HTMLElement>("[data-project-drag-preview]");
				if (card) {
					const { left, top } = card.getBoundingClientRect();
					event.dataTransfer.setDragImage(card, event.clientX - left, event.clientY - top);
				}
			},
			onDragEnd: clearDrag,
		};
	}

	function getDropTargetProps(folderId: string | null): ProjectDropTargetProps {
		function getMovableProject(event: DragEvent<HTMLElement>) {
			if (isSubmitting || !event.dataTransfer.types.includes(PROJECT_DRAG_TYPE)) {
				return undefined;
			}
			return projects.find(
				(project) => project.id === draggedProjectId.current && project.folderId !== folderId,
			);
		}

		return {
			"data-drop-active": dropTarget === folderId,
			onDragOver(event) {
				if (getMovableProject(event)) {
					event.preventDefault();
					event.dataTransfer.dropEffect = "move";
					setDropTarget(folderId);
				}
			},
			onDragLeave(event) {
				if (
					!(
						event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)
					)
				) {
					setDropTarget((target) => (target === folderId ? undefined : target));
				}
			},
			onDrop(event) {
				const project = getMovableProject(event);
				if (!project) {
					return;
				}
				event.preventDefault();
				clearDrag();
				if (event.dataTransfer.getData(PROJECT_DRAG_TYPE) !== project.id) {
					return;
				}
				void submit(`${PROJECT_LIST_URL}/${project.id}/folder`, "PATCH", { folderId });
			},
		};
	}

	return { getDragSourceProps, getDropTargetProps, error, clearError };
}
