import { useState } from "react";
import { useSWRConfig } from "swr";
import { API_URL } from "./config";
import type { ProjectFolder } from "./types";

export const PROJECT_LIST_URL = `${API_URL}/projects`;

export function getFolderPath(id: string, folders: ReadonlyMap<string, ProjectFolder>) {
	const path: ProjectFolder[] = [];
	let folder = folders.get(id);
	while (folder) {
		path.push(folder);
		folder = folder.parentId ? folders.get(folder.parentId) : undefined;
	}
	return path.reverse();
}

export function useProjectListMutation() {
	const { mutate } = useSWRConfig();
	const [error, setError] = useState<string | null>(null);
	const [isSubmitting, setIsSubmitting] = useState(false);

	async function submit(
		url: string,
		method: "POST" | "PATCH" | "DELETE",
		body?: { name: string; parentId?: string | null } | { folderId: string | null },
	) {
		setIsSubmitting(true);
		setError(null);
		try {
			const response = await fetch(url, {
				method,
				...(body && {
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(body),
				}),
			});
			if (!response.ok) {
				const data = (await response.json().catch(() => null)) as { error?: string } | null;
				setError(data?.error ?? "The change could not be saved. Please try again.");
				return false;
			}
			await mutate(PROJECT_LIST_URL);
			return true;
		} catch {
			setError("An unexpected error occurred. Please try again.");
			return false;
		} finally {
			setIsSubmitting(false);
		}
	}

	return { submit, error, clearError: () => setError(null), isSubmitting };
}
