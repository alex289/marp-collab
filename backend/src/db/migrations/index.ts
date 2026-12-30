import type { Database } from "better-sqlite3";
import { logger } from "../../helpers/logger.ts";
import migration001 from "./001_auth_setup.ts";
import migration002 from "./002_projects.ts";
import migration003 from "./003_mcp_auth.ts";
import migration004 from "./004_project_folders.ts";
import migration005 from "./005_nested_project_folders.ts";
import migration006 from "./006_mcp_client_offline_access.ts";
import migration007 from "./007_performance_indexes.ts";
import migration008 from "./008_user_admin.ts";

const migrations = [
	migration001,
	migration002,
	migration003,
	migration004,
	migration005,
	migration006,
	migration007,
	migration008,
];

export const SCHEMA_VERSION = migrations.length;

export function runMigrations(db: Database): void {
	const applyMigrations = db.transaction(() => {
		const currentVersion = db.pragma("user_version", { simple: true }) as number;
		const pendingMigrations = migrations.slice(currentVersion);
		for (const migration of pendingMigrations) {
			try {
				migration.up(db);
			} catch (error) {
				logger.error(error, `Failed to apply migration: ${migration.name}`);
				throw error;
			}
		}

		if (pendingMigrations.length > 0) {
			db.pragma(`user_version = ${migrations.length}`);
		}
		return pendingMigrations;
	});
	const appliedMigrations = applyMigrations.immediate();

	if (appliedMigrations.length === 0) {
		logger.info(`Database schema is up to date (version ${SCHEMA_VERSION}).`);
		return;
	}

	for (const migration of appliedMigrations) {
		logger.info(`Applied migration ${migration.name}`);
	}
	logger.info(
		`Database migrations complete (version ${SCHEMA_VERSION}, ${appliedMigrations.length} applied).`,
	);
}
