import { db } from "../db.ts";

type SessionRow = {
	id: string;
	expiresAt: string | number;
};

type UserSessionRow = SessionRow & {
	token: string;
	createdAt: string | number;
	updatedAt: string | number;
	ipAddress: string | null;
	userAgent: string | null;
};

type UserSession = {
	id: string;
	/** Session credential: never send it to a client. */
	token: string;
	createdAt: Date;
	updatedAt: Date;
	expiresAt: Date;
	ipAddress: string | null;
	userAgent: string | null;
};

const preparedStatements = {
	getSessionsByIds: db.prepare(`
        select id, expiresAt
        from session
        where id in (select value from json_each(?))
    `),
	getSessionsByUserId: db.prepare(`
        select id, token, createdAt, updatedAt, expiresAt, ipAddress, userAgent
        from session
        where userId = ?
    `),
};

/**
 * Returns the ids from `sessionIds` whose session was deleted or has expired.
 */
export function findEndedSessionIds(sessionIds: Iterable<string>, now = Date.now()): string[] {
	const ids = [...sessionIds];
	if (ids.length === 0) {
		return [];
	}

	const rows = preparedStatements.getSessionsByIds.all(JSON.stringify(ids)) as SessionRow[];
	const activeIds = new Set(
		rows.filter((row) => new Date(row.expiresAt).getTime() > now).map((row) => row.id),
	);
	return ids.filter((id) => !activeIds.has(id));
}

/** Returns the user's unexpired sessions, newest first. */
export function getActiveUserSessions(userId: string, now = Date.now()): UserSession[] {
	const rows = preparedStatements.getSessionsByUserId.all(userId) as UserSessionRow[];
	return rows
		.map((row) => ({
			id: row.id,
			token: row.token,
			createdAt: new Date(row.createdAt),
			updatedAt: new Date(row.updatedAt),
			expiresAt: new Date(row.expiresAt),
			ipAddress: row.ipAddress || null,
			userAgent: row.userAgent || null,
		}))
		.filter((session) => session.expiresAt.getTime() > now)
		.sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime());
}
