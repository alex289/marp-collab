import type { Database } from "better-sqlite3";

function up(db: Database) {
	// Dropping the old table clears project.folderId through ON DELETE SET NULL.
	// Keep the assignments and restore them once the replacement table is in place.
	db.exec(`
		create temp table project_folder_assignments as
			select id, folderId from project where folderId is not null;
		create unique index temp.project_folder_assignments_id_idx on project_folder_assignments (id);

		create table project_folder_next (
			id text not null primary key,
			ownerId text not null references "user" (id) on delete cascade,
			name text not null,
			parentId text references project_folder_next (id)
		);
		insert into project_folder_next (id, ownerId, name)
			select id, ownerId, name from project_folder;
		drop table project_folder;
		alter table project_folder_next rename to project_folder;
		create unique index project_folder_root_name_idx
			on project_folder (ownerId, name) where parentId is null;
		create unique index project_folder_child_name_idx
			on project_folder (parentId, name) where parentId is not null;

		update project set folderId = assignment.folderId
			from temp.project_folder_assignments as assignment where project.id = assignment.id;
		drop table temp.project_folder_assignments;
	`);
}

export default { name: "005_nested_project_folders", up };
