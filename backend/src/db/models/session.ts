import { db } from "../db.ts";

type SessionRow = {
	id: string;
	expiresAt: string | number;
};

const preparedStatements = {
	getSessionsByIds: db.prepare(`
        select id, expiresAt
        from session
        where id in (select value from json_each(?))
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
