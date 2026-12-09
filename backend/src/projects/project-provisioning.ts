import { randomUUID } from "node:crypto";
import type { ProjectTemplateId } from "../../../shared/project-templates.ts";
import { createProject, type NewProject } from "../db/models/project.ts";
import { logger } from "../helpers/logger.ts";
import { importProjectFromZip } from "./project-import.ts";
import { seedProjectFromTemplate } from "./project-templates.ts";
import { commitStagedProjectDirectory, deleteProjectDirectory } from "./storage.ts";

type ProjectToProvision = Omit<NewProject, "id">;

async function provisionProject(
	project: ProjectToProvision,
	initializeContent: (stagingId: string) => Promise<unknown>,
): Promise<string> {
	const projectId = randomUUID();
	const stagingId = `staging-${projectId}`;
	let directoryId = stagingId;
	try {
		await initializeContent(stagingId);
		await commitStagedProjectDirectory(stagingId, projectId);
		directoryId = projectId;
		createProject({ ...project, id: projectId });
		return projectId;
	} catch (error) {
		try {
			await deleteProjectDirectory(directoryId);
		} catch (cleanupError) {
			logger.error({ err: cleanupError, directoryId }, "Failed to clean up unpublished project");
		}
		throw error;
	}
}

export function provisionProjectFromTemplate(
	project: ProjectToProvision,
	template: ProjectTemplateId,
	author: string,
): Promise<string> {
	return provisionProject(project, (stagingId) =>
		seedProjectFromTemplate(stagingId, template, project.name, author),
	);
}

export function provisionProjectFromZip(
	project: ProjectToProvision,
	zipData: Uint8Array,
	maxTotalBytes?: number,
): Promise<string> {
	return provisionProject(project, (stagingId) =>
		importProjectFromZip(stagingId, zipData, maxTotalBytes),
	);
}
