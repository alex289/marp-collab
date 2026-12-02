import type { Database } from "better-sqlite3";

function up(db: Database) {
	db.exec(`
		create table project_folder (
			id text not null primary key,
			ownerId text not null references "user" (id) on delete cascade,
			name text not null,
			unique (ownerId, name)
		);
		alter table project add column folderId text references project_folder (id) on delete set null;
		create index project_folderId_idx on project (folderId);
	`);
}

export default {
	name: "004_project_folders",
	up,
	isApplied(db: Database): boolean {
		return Boolean(
			db.prepare("select 1 from pragma_table_info('project') where name = 'folderId'").get(),
		);
	},
};
