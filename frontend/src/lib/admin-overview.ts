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
	return {
		total: users.length,
		admins: users.filter(({ role }) => role === "admin").length,
		storageUsedBytes: users.reduce((sum, user) => sum + user.storageUsedBytes, 0),
		storageLimitBytes: users[0]?.storageLimitBytes ?? 0,
	};
}
