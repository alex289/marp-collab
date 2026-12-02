import { randomUUID } from "node:crypto";
import Database from "better-sqlite3";
import { db } from "../db.ts";

type ProjectFolder = {
	id: string;
	name: string;
	parentId: string | null;
};

const preparedStatements = {
	list: db.prepare<[string], ProjectFolder>(`
		select id, name, parentId
		from project_folder
		where ownerId = ?
		order by name collate nocase, name
	`),
	create: db.prepare(`
		insert into project_folder (id, ownerId, name, parentId)
		values (?, ?, ?, ?)
		on conflict do nothing
	`),
	rename: db.prepare(`
		update project_folder
		set name = ?
		where id = ? and ownerId = ?
	`),
	findOwned: db.prepare<[string, string], ProjectFolder>(`
		select id, name, parentId from project_folder where id = ? and ownerId = ?
	`),
	hasChildren: db.prepare(`select 1 from project_folder where parentId = ? limit 1`),
	rehomeProjects: db.prepare(`update project set folderId = ? where folderId = ? and ownerId = ?`),
	delete: db.prepare(`
		delete from project_folder
		where id = ? and ownerId = ?
	`),
};

export function getProjectFoldersByOwnerId(ownerId: string): ProjectFolder[] {
	return preparedStatements.list.all(ownerId);
}

const createFolder = db.transaction((ownerId: string, name: string, parentId: string | null) => {
	if (parentId !== null && !preparedStatements.findOwned.get(parentId, ownerId)) {
		return { status: "parent-not-found" } as const;
	}
	const id = randomUUID();
	const result = preparedStatements.create.run(id, ownerId, name, parentId);
	return result.changes > 0
		? ({ status: "created", folder: { id, name, parentId } } as const)
		: ({ status: "duplicate" } as const);
});

export function createProjectFolder(ownerId: string, name: string, parentId: string | null) {
	return createFolder.immediate(ownerId, name, parentId);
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

const deleteFolder = db.transaction((id: string, ownerId: string) => {
	const folder = preparedStatements.findOwned.get(id, ownerId);
	if (!folder) {
		return "not-found";
	}
	if (preparedStatements.hasChildren.get(id)) {
		return "has-children";
	}
	preparedStatements.rehomeProjects.run(folder.parentId, id, ownerId);
	preparedStatements.delete.run(id, ownerId);
	return "deleted";
});

export function deleteProjectFolder(id: string, ownerId: string) {
	return deleteFolder.immediate(id, ownerId);
}
