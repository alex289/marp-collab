import { randomUUID } from "node:crypto";
import Database from "better-sqlite3";
import { db } from "../db.ts";

type ProjectFolder = {
	id: string;
	name: string;
};

const preparedStatements = {
	list: db.prepare<[string], ProjectFolder>(`
		select id, name
		from project_folder
		where ownerId = ?
		order by name collate nocase, name
	`),
	create: db.prepare(`
		insert into project_folder (id, ownerId, name)
		values (?, ?, ?)
		on conflict (ownerId, name) do nothing
	`),
	rename: db.prepare(`
		update project_folder
		set name = ?
		where id = ? and ownerId = ?
	`),
	delete: db.prepare(`
		delete from project_folder
		where id = ? and ownerId = ?
	`),
};

export function getProjectFoldersByOwnerId(ownerId: string): ProjectFolder[] {
	return preparedStatements.list.all(ownerId);
}

export function createProjectFolder(ownerId: string, name: string): ProjectFolder | undefined {
	const id = randomUUID();
	const result = preparedStatements.create.run(id, ownerId, name);
	return result.changes > 0 ? { id, name } : undefined;
}

export function renameProjectFolder(
	id: string,
	ownerId: string,
	name: string,
): "renamed" | "not-found" | "duplicate" {
	try {
		const result = preparedStatements.rename.run(name, id, ownerId);
		return result.changes > 0 ? "renamed" : "not-found";
	} catch (error) {
		if (error instanceof Database.SqliteError && error.code === "SQLITE_CONSTRAINT_UNIQUE") {
			return "duplicate";
		}
		throw error;
	}
}

export function deleteProjectFolder(id: string, ownerId: string) {
	return preparedStatements.delete.run(id, ownerId);
}
