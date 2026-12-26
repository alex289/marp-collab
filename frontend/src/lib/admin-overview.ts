import { getStorageLevel } from "./account.ts";
import type { AdminProject, AdminUser } from "./admin.ts";

export type UserFilter = "all" | "admins" | "users";
export type ProjectFilter = "all" | "shared";

function matchesQuery(query: string, ...fields: string[]): boolean {
	const normalizedQuery = query.trim().toLocaleLowerCase();
	return fields.some((field) => field.toLocaleLowerCase().includes(normalizedQuery));
}

export function filterUsers(users: AdminUser[], query: string, filter: UserFilter): AdminUser[] {
	return users.filter(
		({ name, email, role }) =>
			(filter === "all" || (role === "admin") === (filter === "admins")) &&
			matchesQuery(query, name, email),
	);
}

export function filterProjects(
	projects: AdminProject[],
	query: string,
	filter: ProjectFilter,
): AdminProject[] {
	return projects.filter(
		({ name, ownerName, ownerEmail, collaboratorCount }) =>
			(filter === "all" || collaboratorCount > 0) &&
			matchesQuery(query, name, ownerName, ownerEmail),
	);
}

export function summarizeUsers(users: AdminUser[]) {
	let admins = 0;
	let storageUsedBytes = 0;
	let nearLimit = 0;
	let largest: AdminUser | undefined;
	for (const user of users) {
		admins += user.role === "admin" ? 1 : 0;
		storageUsedBytes += user.storageUsedBytes;
		nearLimit += getStorageLevel(user.storageUsedBytes, user.storageLimitBytes) === "ok" ? 0 : 1;
		if (user.storageUsedBytes > (largest?.storageUsedBytes ?? 0)) {
			largest = user;
		}
	}
	return {
		total: users.length,
		admins,
		storageUsedBytes,
		storageLimitBytes: users[0]?.storageLimitBytes ?? 0,
		nearLimit,
		largest,
	};
}
