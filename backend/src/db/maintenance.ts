import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import type { Database } from "better-sqlite3";
import { logger } from "../helpers/logger.ts";

export const MAINTENANCE_INTERVAL_MS = 24 * 60 * 60 * 1000;

const INCREMENTAL_VACUUM_PAGES = 1000;
const STAGING_DIRECTORY_PREFIX = "staging-";
const STAGING_GRACE_PERIOD_MS = 60 * 60 * 1000;

export type PrunedAuthRecords = {
	session: number;
	verification: number;
	oauthAccessToken: number;
	oauthRefreshToken: number;
	oauthClientAssertion: number;
};

type MaintenanceOptions = {
	db: Database;
	presentationsDir: string;
};

/**
 * Better Auth stores SQLite dates as ISO 8601 text; numbers are read as Unix milliseconds.
 * Values SQLite cannot parse become NULL, so the comparison never matches them.
 */
function isBeforeNow(column: string): string {
	return `(case typeof(${column})
		when 'text' then round(unixepoch(${column}, 'subsec') * 1000)
		else ${column}
	end) < @now`;
}

export function pruneExpiredAuthRecords(db: Database, now = Date.now()): PrunedAuthRecords {
	const prune = (table: keyof PrunedAuthRecords, condition = "true") =>
		db
			.prepare(
				`delete from "${table}" where ${isBeforeNow(`"${table}"."expiresAt"`)} and ${condition}`,
			)
			.run({ now }).changes;

	return db
		.transaction(() => {
			// Access tokens go first: the rows left afterwards are live and protect their parents below.
			const oauthAccessToken = prune("oauthAccessToken");
			// Deleting a refresh token cascades to its access tokens.
			const oauthRefreshToken = prune(
				"oauthRefreshToken",
				`("rotationReplayExpiresAt" is null or ${isBeforeNow('"rotationReplayExpiresAt"')})
				and not exists (
					select 1 from "oauthAccessToken" where "refreshId" = "oauthRefreshToken"."id"
				)`,
			);
			// Deleting a session clears sessionId on its access tokens, and Better Auth skips the
			// ended-session check for tokens without one, which would make them valid again.
			const session = prune(
				"session",
				`not exists (select 1 from "oauthAccessToken" where "sessionId" = "session"."id")`,
			);
			return {
				session,
				verification: prune("verification"),
				oauthAccessToken,
				oauthRefreshToken,
				oauthClientAssertion: prune("oauthClientAssertion"),
			};
		})
		.immediate();
}

export function reclaimDatabaseSpace(db: Database): void {
	db.pragma(`incremental_vacuum(${INCREMENTAL_VACUUM_PAGES})`);
	db.pragma("optimize");
}

async function isRecentStagingDirectory(presentationsDir: string, name: string): Promise<boolean> {
	if (!name.startsWith(STAGING_DIRECTORY_PREFIX)) {
		return false;
	}
	const stats = await stat(join(presentationsDir, name), { throwIfNoEntry: false });
	return !stats || Date.now() - stats.mtimeMs < STAGING_GRACE_PERIOD_MS;
}

/** Only reports: with a wrong or restored database, every project directory looks orphaned. */
export async function findOrphanedProjectDirectories(
	db: Database,
	presentationsDir: string,
): Promise<string[]> {
	let entries;
	try {
		entries = await readdir(presentationsDir, { withFileTypes: true });
	} catch (error) {
		if (error instanceof Error && "code" in error && error.code === "ENOENT") {
			return [];
		}
		throw error;
	}

	const projectIds = new Set(db.prepare("select id from project").pluck().all());
	const orphaned: string[] = [];
	for (const entry of entries) {
		if (!entry.isDirectory() || projectIds.has(entry.name)) {
			continue;
		}
		// A new project is staged here before its database row exists.
		if (!(await isRecentStagingDirectory(presentationsDir, entry.name))) {
			orphaned.push(entry.name);
		}
	}
	return orphaned.sort();
}

export async function runMaintenance({ db, presentationsDir }: MaintenanceOptions): Promise<void> {
	try {
		const pruned = pruneExpiredAuthRecords(db);
		const total = Object.values(pruned).reduce((sum, count) => sum + count, 0);
		if (total > 0) {
			logger.info({ pruned }, `Pruned ${total} expired auth records`);
		}
	} catch (error) {
		logger.error({ err: error }, "Pruning expired auth records failed");
	}

	try {
		reclaimDatabaseSpace(db);
	} catch (error) {
		logger.error({ err: error }, "Reclaiming database space failed");
	}

	try {
		const directories = await findOrphanedProjectDirectories(db, presentationsDir);
		if (directories.length > 0) {
			logger.warn(
				{ count: directories.length, directories },
				"Found project directories without a database entry. Nothing was deleted; check them and remove them manually if they are not needed",
			);
		}
	} catch (error) {
		logger.error({ err: error }, "Scanning for orphaned project directories failed");
	}
}

/** Runs maintenance immediately and then once per interval. */
export function startMaintenanceSchedule(
	options: MaintenanceOptions,
	intervalMs = MAINTENANCE_INTERVAL_MS,
): () => void {
	void runMaintenance(options);
	const timer = setInterval(() => void runMaintenance(options), intervalMs);
	timer.unref();

	return () => clearInterval(timer);
}
