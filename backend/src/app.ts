import type { Server } from "node:http";
import { serve } from "@hono/node-server";
import { type Context, Hono, type Next } from "hono";
import { handleAuthRequest } from "./auth.ts";
import { promoteConfiguredAdmins } from "./auth/admin-emails.ts";
import { getAuthProviderSummaries } from "./auth/config.ts";
import { trimTrailingSlash } from "hono/trailing-slash";
import { secureHeaders } from "hono/secure-headers";
import { bodyLimit } from "hono/body-limit";
import { compress } from "hono/compress";
import { HTTPException } from "hono/http-exception";
import { serveStatic } from "@hono/node-server/serve-static";
import { extname } from "node:path";
import { isDev } from "./helpers/isDev.ts";
import { serveAppShell } from "./helpers/app-shell.ts";
import { authSecretProblem, rotatedSecretsProblem } from "./helpers/auth-secret.ts";
import type { HonoVariables } from "./types.ts";
import { WebSocketServer } from "ws";
import { logger } from "./helpers/logger.ts";
import { logStartup } from "./helpers/startup-log.ts";
import { shutdownOnSignals } from "./helpers/shutdown.ts";
import { db } from "./db/db.ts";
import { SCHEMA_VERSION } from "./db/migrations/index.ts";
import apiRouter from "./routes/api.ts";
import { collabServer } from "./collab/hocuspocus.ts";
import { apiAuthMiddleware } from "./middleware/api-auth-middleware.ts";
import { startMaintenanceSchedule } from "./db/maintenance.ts";
import { presentationsDir } from "./projects/storage.ts";
import { StorageQuotaError, userStorageLimitBytes } from "./projects/storage-quota.ts";
import { headRequestMiddleware } from "./middleware/head-request-middleware.ts";
import { requestTimeoutMiddleware } from "./middleware/request-timeout-middleware.ts";
import { sameOriginMiddleware } from "./middleware/same-origin-middleware.ts";
import { mcpRouter } from "./mcp/routes.ts";
import { cors } from "hono/cors";

const authSecretError =
	authSecretProblem(process.env.AUTH_SECRET) ??
	rotatedSecretsProblem(process.env.BETTER_AUTH_SECRETS);
if (authSecretError) {
	if (!isDev()) {
		throw new Error(`${authSecretError}. Generate one with: openssl rand -base64 32`);
	}
	logger.warn(`${authSecretError}. This is refused outside development.`);
}

if (!isDev() && !process.env.URL?.trim()) {
	logger.warn(
		"URL is not set; defaulting to http://localhost:5173. Set URL to your public origin outside development.",
	);
}

const promotedAdmins = promoteConfiguredAdmins();

const app = new Hono<{ Variables: HonoVariables }>();

app.use(headRequestMiddleware);
app.use(requestTimeoutMiddleware);
app.use(trimTrailingSlash());
// secureHeaders writes after the route handler. Set the CORP default earlier so the asset route can override it.
app.use(secureHeaders({ crossOriginResourcePolicy: false }));
app.use((c, next) => {
	c.header("X-Robots-Tag", "noindex, nofollow, noarchive");
	c.header("Cross-Origin-Resource-Policy", "same-origin");
	return next();
});

const bodyTooLarge = (c: Context) => c.text("Body is too large", { status: 413 });
const maxBodySizeMb = Number(process.env.MAX_BODY_SIZE_MB ?? 200);
// Hono buffers chunked bodies up to the limit, so only authenticated upload routes get the large one.
const uploadBodyLimit = bodyLimit({ maxSize: maxBodySizeMb * 1024 * 1024, onError: bodyTooLarge });
const mcpBodyLimit = bodyLimit({ maxSize: 4 * 1024 * 1024, onError: bodyTooLarge });
const defaultBodyLimit = bodyLimit({ maxSize: 1024 * 1024, onError: bodyTooLarge });
const uploadPathPattern = /^\/api\/v1\/projects\/(?:import|[^/]+\/files\/upload)$/;
app.use((c, next) => {
	if (c.req.method === "POST" && uploadPathPattern.test(c.req.path)) {
		// Limited after authentication below.
		return next();
	}
	return c.req.path === "/mcp" || c.req.path.startsWith("/mcp/")
		? mcpBodyLimit(c, next)
		: defaultBodyLimit(c, next);
});
app.use(compress());

// Browser MCP clients need to read OAuth challenge and DPoP nonce headers.
app.use(
	"/mcp",
	cors({
		origin: "*",
		exposeHeaders: ["WWW-Authenticate", "MCP-Protocol-Version", "DPoP-Nonce"],
		allowMethods: ["POST", "OPTIONS"],
	}),
);
app.use("/.well-known/*", cors({ origin: "*" }));
app.route("/", mcpRouter);

app.on(["GET", "POST"], "/api/v1/auth/*", (c) => {
	return handleAuthRequest(c.req.raw);
});

app.use("/api/*", sameOriginMiddleware(process.env.URL ?? "http://localhost:5173"));
app.use("/api/*", apiAuthMiddleware);
// Hono's body limit buffers chunked bodies in memory before any handler runs. Browsers send a
// length for these requests.
const requireContentLength = (c: Context, next: Next) =>
	c.req.header("transfer-encoding") ? c.text("Content-Length required", { status: 411 }) : next();
app.post("/api/v1/projects/import", requireContentLength, uploadBodyLimit);
app.post("/api/v1/projects/:projectId/files/upload", requireContentLength, uploadBodyLimit);

app.route("/api/v1", apiRouter);

app.all("/api/*", (c) => {
	return c.json({ error: "Not Found" }, 404);
});

if (!isDev()) {
	const appShell = serveAppShell("./frontend");
	app.get("/index.html", (c) => c.redirect("/", 301));
	// The shell carries a per-response CSP nonce, so it must not come from the static handler.
	app.get("/", appShell);

	const staticHandler = serveStatic({
		root: "./frontend",
		precompressed: true,
		onFound: (_path, c) => {
			if (c.req.path.startsWith("/assets/")) {
				// Vite content-hashes files under /assets/, so they can be cached long-term.
				c.header("Cache-Control", "public, max-age=31536000, immutable");
			} else {
				// Revalidate unhashed root files and service workers so they pick up each deploy.
				c.header("Cache-Control", "no-cache");
			}
		},
	});
	// Skip synchronous filesystem stats for extensionless SPA routes.
	app.use("*", (c, next) => (extname(c.req.path) !== "" ? staticHandler(c, next) : next()));

	// Client-side routes need the app shell when no static file matches.
	app.get("*", appShell);
}

app.onError((err, c) => {
	if (err instanceof HTTPException) {
		return c.json({ error: err.message }, err.status);
	}
	if (err instanceof StorageQuotaError) {
		return c.json({ error: err.message }, 413);
	}

	logger.error(err);

	return c.json({ error: "Internal Server Error" }, 500);
});

// The ws default is 100 MiB; editable files are capped at 10 MiB.
const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024 });
// An unhandled WebSocket server error would throw synchronously.
wss.on("error", (err) => {
	logger.error(err, "WebSocket server error");
});

const server = serve(
	{
		fetch: app.fetch,
		port: Number(process.env.PORT ?? 8787),
		hostname: process.env.HOSTNAME ?? undefined,
		websocket: { server: wss },
	},
	async (info) => {
		await collabServer.hooks("onListen", {
			instance: collabServer,
			configuration: collabServer.configuration,
			port: info.port,
		});
		logStartup({
			addressInfo: info,
			providers: getAuthProviderSummaries(),
			schemaVersion: SCHEMA_VERSION,
			maxBodySizeMb,
			maxUserStorageMb: userStorageLimitBytes() / (1024 * 1024),
			promotedAdmins,
		});
		startMaintenanceSchedule({ db, presentationsDir });
	},
);

shutdownOnSignals({
	// serve() creates an HTTP/1 server unless it is given another createServer.
	httpServer: server as Server,
	webSocketServer: wss,
	collabServer,
	database: db,
});
