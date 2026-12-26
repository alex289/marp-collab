import { useState } from "react";
import { toast } from "sonner";
import useSWR, { useSWRConfig } from "swr";
import { API_URL } from "./config";
import { PROJECT_LIST_URL } from "./project-folders";

export type AdminUser = {
	id: string;
	name: string;
	email: string;
	role: "admin" | "user";
	createdAt: string;
	projectCount: number;
	storageUsedBytes: number;
	storageLimitBytes: number;
};

export type AdminProject = {
	id: string;
	name: string;
	ownerId: string;
	ownerName: string;
	ownerEmail: string;
	createdAt: string;
	updatedAt: string;
	storageBytes: number;
	collaboratorCount: number;
};

const ADMIN_USERS_URL = `${API_URL}/admin/users`;
const ADMIN_PROJECTS_URL = `${API_URL}/admin/projects`;

async function requestAdmin<T>(url: string, method = "GET", body?: object): Promise<T> {
	const response = await fetch(url, {
		method,
		...(body && {
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(body),
		}),
	});
	if (!response.ok) {
		const data = (await response.json().catch(() => null)) as { error?: string } | null;
		throw new Error(data?.error ?? `Request failed: ${response.status} ${response.statusText}`);
	}
	return response.json() as Promise<T>;
}

type AdminUsersResponse = { users: AdminUser[] };
type AdminProjectsResponse = { projects: AdminProject[] };

export function useAdminUsers() {
	return useSWR<AdminUsersResponse, Error>(ADMIN_USERS_URL, (url: string) =>
		requestAdmin<AdminUsersResponse>(url),
	);
}

export function useAdminProjects() {
	return useSWR<AdminProjectsResponse, Error>(ADMIN_PROJECTS_URL, (url: string) =>
		requestAdmin<AdminProjectsResponse>(url),
	);
}

export function useAdminMutation() {
	const { mutate } = useSWRConfig();
	const [error, setError] = useState<string | null>(null);
	const [isSubmitting, setIsSubmitting] = useState(false);

	async function submit(
		path: string,
		method: "POST" | "PATCH" | "DELETE",
		successMessage: string,
		body?: object,
	): Promise<boolean> {
		setIsSubmitting(true);
		setError(null);
		try {
			await requestAdmin(`${API_URL}/admin${path}`, method, body);
			toast.success(successMessage);
			return true;
		} catch (error) {
			setError(error instanceof Error ? error.message : "An unexpected error occurred.");
			return false;
		} finally {
			setIsSubmitting(false);
			// A refused change usually means these lists are out of date.
			for (const key of [ADMIN_USERS_URL, ADMIN_PROJECTS_URL, PROJECT_LIST_URL]) {
				void mutate(key);
			}
		}
	}

	return { submit, error, clearError: () => setError(null), isSubmitting };
}
