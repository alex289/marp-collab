import type { MiddlewareHandler } from "hono";
import { timeout } from "hono/timeout";

const SECOND = 1000;
const MINUTE = 60 * SECOND;

const DEFAULT_TIMEOUT_MS = 30 * SECOND;

/** Each must outlast the limits its handler sets, or the client sees a 504 for work that succeeds. */
const SLOW_REQUESTS: Array<{ methods: string[]; path: RegExp; timeoutMs: number }> = [
	// Node itself stops receiving a request after five minutes.
	{
		methods: ["POST"],
		path: /^\/api\/v1\/projects\/(?:import|[^/]+\/files\/upload)$/,
		timeoutMs: 5 * MINUTE,
	},
	// Gotenberg gets two minutes to print a PDF.
	{
		methods: ["GET", "HEAD"],
		path: /^\/api\/v1\/projects\/[^/]+\/export\/pdf\//,
		timeoutMs: 3 * MINUTE,
	},
	// A sync runs up to three Git tasks of three minutes each. MCP tools can start one too.
	{
		methods: ["PUT", "POST"],
		path: /^\/api\/v1\/projects\/[^/]+\/git(?:\/(?:pull|push))?$/,
		timeoutMs: 10 * MINUTE,
	},
	{ methods: ["POST"], path: /^\/mcp$/, timeoutMs: 10 * MINUTE },
];

export function requestTimeoutMs(method: string, path: string): number {
	return (
		SLOW_REQUESTS.find((request) => request.methods.includes(method) && request.path.test(path))
			?.timeoutMs ?? DEFAULT_TIMEOUT_MS
	);
}

export const requestTimeoutMiddleware: MiddlewareHandler = (c, next) =>
	timeout(requestTimeoutMs(c.req.method, c.req.path))(c, next);
