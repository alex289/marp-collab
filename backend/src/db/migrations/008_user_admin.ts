import type { Database } from "better-sqlite3";

export default {
	name: "008_user_admin",
	up: (db: Database) => {
		db.exec(`alter table "user" add column "role" text not null default 'user'`);
	},
};
