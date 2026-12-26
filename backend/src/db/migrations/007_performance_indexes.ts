import type { Database } from "better-sqlite3";

export default {
	name: "007_performance_indexes",
	up: (db: Database) => {
		db.exec(`
			create index if not exists project_ownerId_createdAt_idx
				on project (ownerId, createdAt desc);
			create index if not exists project_collaborator_userId_createdAt_idx
				on project_collaborator (userId, createdAt);
			create index if not exists project_folder_ownerId_name_idx
				on project_folder (ownerId, name collate nocase);
		`);
	},
};
