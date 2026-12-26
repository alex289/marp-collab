import { db } from "../db.ts";

export const USER_ROLES = ["admin", "user"] as const;
export type UserRole = (typeof USER_ROLES)[number];

type User = {
	userId: string;
	name: string;
	email: string;
};

type UserRow = {
	id: string;
	name: string;
	email: string;
};

type UserAccount = {
	id: string;
	name: string;
	email: string;
	role: UserRole;
	createdAt: Date;
};

type UserAccountRow = Omit<UserAccount, "createdAt"> & { createdAt: string | number };

function rowToUser(row: UserRow): User {
	return {
		userId: row.id,
		name: row.name,
		email: row.email,
	};
}

const preparedStatements = {
	getUserByEmail: db.prepare(`
        select id, name, email
        from user
        where email = ?
    `),
	getUserById: db.prepare(`
        select id, name, email
        from user
        where id = ?
    `),
	getUserAccounts: db.prepare(`
		select id, name, email, role, createdAt
		from user
		order by name collate nocase, email
	`),
	getUserRole: db.prepare(`
		select role
		from user
		where id = ?
	`),
	getAdminIds: db.prepare(`
		select id
		from user
		where role = 'admin'
	`),
	setUserRole: db.prepare(`
		update user
		set role = ?
		where id = ?
	`),
	promoteUsersByEmail: db.prepare(`
		update user
		set role = 'admin'
		where role <> 'admin' and lower(email) in (select value from json_each(?))
	`),
	deleteUser: db.prepare(`
		delete from user
		where id = ?
	`),
};

export function getUserByEmail(email: string): User | undefined {
	const row = preparedStatements.getUserByEmail.get(email) as UserRow | undefined;
	if (!row) {
		return undefined;
	}
	return rowToUser(row);
}

export function getUserById(id: string): User | undefined {
	const row = preparedStatements.getUserById.get(id) as UserRow | undefined;
	return row ? rowToUser(row) : undefined;
}

export function getUserAccounts(): UserAccount[] {
	const rows = preparedStatements.getUserAccounts.all() as UserAccountRow[];
	return rows.map((row) => ({ ...row, createdAt: new Date(row.createdAt) }));
}

export function getUserRole(id: string): UserRole | undefined {
	const row = preparedStatements.getUserRole.get(id) as { role: UserRole } | undefined;
	return row?.role;
}

export function getAdminIds(): string[] {
	const rows = preparedStatements.getAdminIds.all() as Array<{ id: string }>;
	return rows.map((row) => row.id);
}

export function setUserRole(id: string, role: UserRole) {
	return preparedStatements.setUserRole.run(role, id);
}

/** Expects lowercase addresses. */
export function promoteUsersByEmail(emails: Iterable<string>): number {
	return preparedStatements.promoteUsersByEmail.run(JSON.stringify([...emails])).changes;
}

export function deleteUser(id: string) {
	return preparedStatements.deleteUser.run(id);
}
