import { randomUUID } from "node:crypto";
import type { ProjectTemplateId } from "../../../shared/project-templates.ts";
import { createProject, type NewProject } from "../db/models/project.ts";
import { logger } from "../helpers/logger.ts";
import { importProjectFromZip } from "./project-import.ts";
import { seedProjectFromTemplate } from "./project-templates.ts";
import { assertUserStorageAvailable, withUserStorage } from "./storage-quota.ts";
import {
	commitStagedProjectDirectory,
	deleteProjectDirectory,
	getProjectContentUsage,
} from "./storage.ts";

type ProjectToProvision = Omit<NewProject, "id">;

/** Runs `publish` once the staged content may be published; throws to refuse it. */
type PublishGuard = (stagingId: string, publish: () => Promise<void>) => Promise<void>;

async function provisionProject(
	project: ProjectToProvision,
	initializeContent: (stagingId: string) => Promise<unknown>,
	guardPublish: PublishGuard = (_stagingId, publish) => publish(),
): Promise<string> {
	const projectId = randomUUID();
	const stagingId = `staging-${projectId}`;
	let directoryId = stagingId;
	try {
		await initializeContent(stagingId);
		await guardPublish(stagingId, async () => {
			await commitStagedProjectDirectory(stagingId, projectId);
			directoryId = projectId;
			createProject({ ...project, id: projectId });
		});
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

/**
 * `maxTotalBytes` refuses an archive early, while extracting. The owner's other writes can use
 * the same space meanwhile, so the staged files are checked against the quota again, with the
 * owner's writes held back, right before they are published. Extraction itself runs outside
 * that queue, so it does not hold up the owner's uploads.
 */
export function provisionProjectFromZip(
	project: ProjectToProvision,
	zipData: Uint8Array,
	maxTotalBytes?: number,
): Promise<string> {
	return provisionProject(
		project,
		(stagingId) => importProjectFromZip(stagingId, zipData, maxTotalBytes),
		(stagingId, publish) =>
			withUserStorage(project.ownerId, async () => {
				const { totalBytes } = await getProjectContentUsage(stagingId);
				await assertUserStorageAvailable(project.ownerId, totalBytes);
				await publish();
			}),
	);
}
