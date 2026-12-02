import { Hono } from "hono";
import collaboratorRoutes from "./projects/collaborator-routes.ts";
import contentRoutes from "./projects/content-routes.ts";
import exportRoutes from "./projects/export-routes.ts";
import importRoutes from "./projects/import-routes.ts";
import folderRoutes from "./projects/folder-routes.ts";
import gitRoutes from "./projects/git-routes.ts";
import searchRoutes from "./projects/search-routes.ts";
import {
	requireProjectAccess,
	type ProjectRouteVariables,
} from "../../middleware/project-access-middleware.ts";
import projectRoutes from "./projects/project-routes.ts";

const app = new Hono<{ Variables: ProjectRouteVariables }>();

app.route("/import", importRoutes);
app.route("/folders", folderRoutes);

app.use("/:projectId/*", requireProjectAccess);

app.route("/", projectRoutes);
app.route("/", collaboratorRoutes);
app.route("/", exportRoutes);
app.route("/", gitRoutes);
app.route("/", searchRoutes);
app.route("/", contentRoutes);

export default app;
