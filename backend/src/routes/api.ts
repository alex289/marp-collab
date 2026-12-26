import { Hono } from "hono";
import type { HonoVariables } from "../types.ts";
import accountRouter from "./api/account.ts";
import adminRouter from "./api/admin.ts";
import collabRouter from "./api/collab.ts";
import authProvidersRouter from "./api/auth-providers.ts";
import healthRouter from "./api/health.ts";
import projectsRouter from "./api/projects.ts";
import { mcpConsentRouter } from "../mcp/routes.ts";

const app = new Hono<{ Variables: HonoVariables }>();

app.route("/account", accountRouter);
app.route("/health", healthRouter);
app.route("/collab", collabRouter);
app.route("/auth-providers", authProvidersRouter);
app.route("/projects", projectsRouter);
app.route("/admin", adminRouter);
app.route("/mcp", mcpConsentRouter);

export default app;
