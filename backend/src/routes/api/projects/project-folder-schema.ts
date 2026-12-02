import z from "zod";
import { projectNameInput } from "./project-name-schema.ts";

export const projectFolderInput = z.object({ folderId: z.uuid().nullable() });

export const projectNameAndFolderInput = projectNameInput.extend({
	folderId: projectFolderInput.shape.folderId.optional(),
});
