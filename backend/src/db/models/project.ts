import { db } from "../db.ts";

export type Project = {
	id: string;
	name: string;
	createdAt: Date;
	updatedAt: Date;
	ownerId: string;
	folderId: string | null;
};

export type NewProject = Pick<Project, "id" | "name" | "ownerId"> & {
	folderId?: string | null;
};

type ProjectRow = Omit<Project, "createdAt" | "updatedAt"> & {
	createdAt: string;
	updatedAt: string;
};

function rowToProject(row: ProjectRow): Project {
	return {
		...row,
		createdAt: new Date(row.createdAt),
		updatedAt: new Date(row.updatedAt),
	};
}

const preparedStatements = {
	getProjectById: db.prepare(`
		select id, name, createdAt, updatedAt, ownerId, folderId
		from project
		where id = ?
    `),
	getProjectsByOwnerId: db.prepare(`
		select id, name, createdAt, updatedAt, ownerId, folderId
		from project
		where ownerId = ?
		order by createdAt desc
    `),
	createProject: db.prepare(`
		insert into project (id, name, createdAt, updatedAt, ownerId, folderId)
		select @id, @name, @now, @now, @ownerId, @folderId
		where @folderId is null or exists (
			select 1 from project_folder where id = @folderId and ownerId = @ownerId
		)
    `),
	updateProject: db.prepare(`
        update project
        set name = ?, updatedAt = ?
        where id = ?
    `),
	setProjectFolder: db.prepare(`
		update project
		set folderId = @folderId
		where id = @id and ownerId = @ownerId
			and (@folderId is null or exists (
				select 1 from project_folder where id = @folderId and ownerId = @ownerId
			))
	`),
	deleteProject: db.prepare(`
        delete from project
        where id = ? and ownerId = ?
    `),
};

export class ProjectFolderNotFoundError extends Error {
	constructor() {
		super("Folder not found");
	}
}

export function getProjectById(projectId: string): Project | undefined {
	const row = preparedStatements.getProjectById.get(projectId) as ProjectRow | undefined;
	if (!row) {
		return undefined;
	}
	return rowToProject(row);
}

export function getProjectsByOwnerId(ownerId: string): Project[] {
	const rows = preparedStatements.getProjectsByOwnerId.all(ownerId) as ProjectRow[];
	return rows.map(rowToProject);
}

export function createProject(project: NewProject) {
	const result = preparedStatements.createProject.run({
		...project,
		folderId: project.folderId ?? null,
		now: new Date().toISOString(),
	});
	if (result.changes === 0) {
		throw new ProjectFolderNotFoundError();
	}
	return result;
}

export function updateProject(project: Pick<Project, "id" | "name">) {
	return preparedStatements.updateProject.run(project.name, new Date().toISOString(), project.id);
}

export function setProjectFolder(id: string, ownerId: string, folderId: string | null) {
	return preparedStatements.setProjectFolder.run({ id, ownerId, folderId });
}

export function deleteProject(projectId: string, ownerId: string) {
	return preparedStatements.deleteProject.run(projectId, ownerId);
}
