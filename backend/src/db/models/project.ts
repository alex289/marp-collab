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

type ProjectSummary = Omit<Project, "folderId"> & {
	ownerName: string;
	ownerEmail: string;
	collaboratorCount: number;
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

type ProjectWithAccessRow = ProjectRow & {
	collaboratorReadOnly: number | null;
};

const preparedStatements = {
	getProjectById: db.prepare(`
		select id, name, createdAt, updatedAt, ownerId, folderId
		from project
		where id = ?
    `),
	getProjectWithCollaboratorRole: db.prepare(`
		select p.id, p.name, p.createdAt, p.updatedAt, p.ownerId, p.folderId,
			pc.readOnly as collaboratorReadOnly
		from project p
		left join project_collaborator pc on pc.projectId = p.id and pc.userId = ?
		where p.id = ?
	`),
	getProjectOwnerId: db.prepare(`
		select ownerId
		from project
		where id = ?
	`),
	getProjectIdsByOwnerId: db.prepare(`
		select id
		from project
		where ownerId = ?
	`),
	getProjectsByOwnerId: db.prepare(`
		select id, name, createdAt, updatedAt, ownerId, folderId
		from project
		where ownerId = ?
		order by createdAt desc
    `),
	getProjectSummaries: db.prepare(`
		select p.id, p.name, p.createdAt, p.updatedAt, p.ownerId,
			owner.name as ownerName, owner.email as ownerEmail,
			(select count(*) from project_collaborator pc where pc.projectId = p.id) as collaboratorCount
		from project p
		join user owner on owner.id = p.ownerId
		order by p.name collate nocase, p.createdAt
	`),
	setProjectOwner: db.prepare(`
		update project
		set ownerId = ?, folderId = null
		where id = ?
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

export function getProjectWithCollaboratorRole(
	projectId: string,
	userId: string,
): { project: Project; collaboratorReadOnly: boolean | null } | undefined {
	const row = preparedStatements.getProjectWithCollaboratorRole.get(userId, projectId) as
		| ProjectWithAccessRow
		| undefined;
	if (!row) {
		return undefined;
	}
	const { collaboratorReadOnly, ...projectRow } = row;
	return {
		project: rowToProject(projectRow),
		collaboratorReadOnly: collaboratorReadOnly === null ? null : collaboratorReadOnly === 1,
	};
}

export function getProjectOwnerId(projectId: string): string | undefined {
	const row = preparedStatements.getProjectOwnerId.get(projectId) as
		| { ownerId: string }
		| undefined;
	return row?.ownerId;
}

export function getProjectIdsByOwnerId(ownerId: string): string[] {
	const rows = preparedStatements.getProjectIdsByOwnerId.all(ownerId) as Array<{ id: string }>;
	return rows.map((row) => row.id);
}

export function getProjectsByOwnerId(ownerId: string): Project[] {
	const rows = preparedStatements.getProjectsByOwnerId.all(ownerId) as ProjectRow[];
	return rows.map(rowToProject);
}

export function getProjectSummaries(): ProjectSummary[] {
	const rows = preparedStatements.getProjectSummaries.all() as Array<
		Omit<ProjectSummary, "createdAt" | "updatedAt"> & { createdAt: string; updatedAt: string }
	>;
	return rows.map((row) => ({
		...row,
		createdAt: new Date(row.createdAt),
		updatedAt: new Date(row.updatedAt),
	}));
}

/** Folders belong to their owner, so the project moves to the new owner's top level. */
export function setProjectOwner(projectId: string, ownerId: string) {
	return preparedStatements.setProjectOwner.run(ownerId, projectId);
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
