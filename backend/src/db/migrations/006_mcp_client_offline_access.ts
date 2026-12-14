import type { Database } from "better-sqlite3";

function up(db: Database) {
	const rows = db
		.prepare('select id, scopes from "oauthClient" where scopes is not null')
		.all() as Array<{ id: string; scopes: string }>;
	const update = db.prepare('update "oauthClient" set scopes = ? where id = ?');

	for (const row of rows) {
		let parsed: unknown;
		try {
			parsed = JSON.parse(row.scopes);
		} catch {
			continue;
		}
		if (
			!Array.isArray(parsed) ||
			!parsed.every((value): value is string => typeof value === "string")
		) {
			continue;
		}
		if (parsed.includes("presentations:read") && !parsed.includes("offline_access")) {
			update.run(JSON.stringify([...parsed, "offline_access"]), row.id);
		}
	}
}

export default { name: "006_mcp_client_offline_access", up };
