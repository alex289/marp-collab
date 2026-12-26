import { after, before, describe, test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { captureAuditEvents } from "../helpers/capture-audit-events.ts";

const ORIGIN = "http://localhost:5173";
const CLIENT_IP = "203.0.113.7";
const ENV_NAMES = [
	"DATA_PATH",
	"AUTH_SECRET",
	"URL",
	"AUTH_PROVIDER_TEST_NAME",
	"AUTH_PROVIDER_TEST_CLIENT_ID",
	"AUTH_PROVIDER_TEST_CLIENT_SECRET",
	"AUTH_PROVIDER_TEST_AUTHORIZATION_URL",
	"AUTH_PROVIDER_TEST_TOKEN_URL",
	"AUTH_PROVIDER_TEST_USER_INFO_URL",
];

describe("authentication audit events", () => {
	let tempDir: string;
	let provider: Server;
	let tokenStatus = 200;
	let signIns = 0;
	let db: typeof import("../db/db.ts").db;
	let auth: typeof import("../auth.ts").auth;
	let handleAuthRequest: typeof import("../auth.ts").handleAuthRequest;

	before(async () => {
		provider = createServer((request, response) => {
			response.setHeader("content-type", "application/json");
			if (request.url === "/token") {
				response.statusCode = tokenStatus;
				response.end(JSON.stringify({ access_token: "provider-token", token_type: "Bearer" }));
				return;
			}
			response.end(
				JSON.stringify({
					id: "subject-1",
					sub: "subject-1",
					name: "Audited",
					email: "audited@example.com",
					email_verified: true,
				}),
			);
		});
		await new Promise<void>((resolve) => provider.listen(0, "127.0.0.1", resolve));
		const providerUrl = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`;
		tempDir = await mkdtemp(join(tmpdir(), "marp-test-auth-audit-"));
		Object.assign(process.env, {
			DATA_PATH: tempDir,
			AUTH_SECRET: "auth-audit-test-secret-at-least-32-characters",
			URL: ORIGIN,
			AUTH_PROVIDER_TEST_NAME: "Test",
			AUTH_PROVIDER_TEST_CLIENT_ID: "client",
			AUTH_PROVIDER_TEST_CLIENT_SECRET: "provider-client-secret",
			AUTH_PROVIDER_TEST_AUTHORIZATION_URL: `${providerUrl}/authorize`,
			AUTH_PROVIDER_TEST_TOKEN_URL: `${providerUrl}/token`,
			AUTH_PROVIDER_TEST_USER_INFO_URL: `${providerUrl}/userinfo`,
		});
		({ auth, handleAuthRequest } = await import("../auth.ts"));
		({ db } = await import("../db/db.ts"));
	});

	after(async () => {
		db?.close();
		await new Promise((resolve) => provider.close(resolve));
		await rm(tempDir, { recursive: true, force: true });
		for (const name of ENV_NAMES) {
			delete process.env[name];
		}
	});

	function request(
		path: string,
		{ body, cookie, ip = CLIENT_IP }: { body?: object; cookie?: string; ip?: string } = {},
		origin = ORIGIN,
	) {
		const headers = new Headers({ origin, "x-forwarded-for": ip });
		if (cookie) {
			headers.set("cookie", cookie);
		}
		if (body) {
			headers.set("content-type", "application/json");
		}
		return handleAuthRequest(
			new Request(`${ORIGIN}/api/v1/auth${path}`, {
				method: body ? "POST" : "GET",
				headers,
				body: body && JSON.stringify(body),
			}),
		);
	}

	function cookiesOf(response: Response): string {
		return response.headers
			.getSetCookie()
			.map((cookie) => cookie.split(";", 1)[0])
			.join("; ");
	}

	async function startSignIn(errorCallbackURL = "/login") {
		const response = await request("/sign-in/social", {
			body: { provider: "test", callbackURL: "/", errorCallbackURL },
			// Better Auth allows only a few sign-ins per client in a short time.
			ip: `198.51.100.${(signIns += 1)}`,
		});
		equal(response.status, 200, await response.clone().text());
		const { url } = (await response.json()) as { url: string };
		return { state: new URL(url).searchParams.get("state")!, cookie: cookiesOf(response) };
	}

	async function signIn() {
		const { state, cookie } = await startSignIn();
		const response = await request(`/callback/test?code=provider-code&state=${state}`, { cookie });
		equal(response.status, 302);
		return { state, cookie: cookiesOf(response), location: response.headers.get("location") };
	}

	test("records sign-up, sign-in and sign-out without credentials", async (t) => {
		const events = captureAuditEvents(t);
		const { state, cookie, location } = await signIn();
		equal(location, "/");
		const session = db.prepare("select id, token, userId from session").get() as {
			id: string;
			token: string;
			userId: string;
		};
		equal((await request("/sign-out", { body: {}, cookie })).status, 200);

		const common = { audit: true, outcome: "success", actorUserId: session.userId, ip: CLIENT_IP };
		deepEqual(events, [
			{
				...common,
				level: "info",
				event: "auth.user.created",
				targetType: "user",
				targetId: session.userId,
			},
			{
				...common,
				level: "info",
				event: "auth.session.created",
				targetType: "session",
				targetId: session.id,
			},
			{
				...common,
				level: "warn",
				event: "auth.session.revoked",
				targetType: "session",
				targetId: session.id,
			},
		]);
		const logged = JSON.stringify(events);
		for (const secret of [session.token, state, "provider-code", "provider-token", "audited@"]) {
			equal(logged.includes(secret), false, secret);
		}
	});

	test("records an expired session as expired, not revoked", async (t) => {
		const events = captureAuditEvents(t);
		const { cookie } = await signIn();
		events.length = 0;
		db.prepare("update session set expiresAt = ?").run(new Date(Date.now() - 1000).toISOString());
		await auth.api.getSession({
			headers: new Headers({ cookie }),
			query: { disableCookieCache: true },
		});
		deepEqual(
			events.map(({ event, level }) => ({ event, level })),
			[{ event: "auth.session.expired", level: "info" }],
		);
	});

	test("records failed OAuth callbacks, which Better Auth answers with a redirect", async (t) => {
		const events = captureAuditEvents(t);
		const missingState = await request("/callback/test?code=stray-code");
		equal(missingState.status, 302);

		const denied = await startSignIn("/login?error=earlier_error");
		await request(
			`/callback/test?error=access_denied&error_description=private-text&state=${denied.state}`,
			{ cookie: denied.cookie },
		);

		const unusual = await startSignIn();
		await request(`/callback/test?error=${encodeURIComponent("a b\nc")}&state=${unusual.state}`, {
			cookie: unusual.cookie,
		});

		tokenStatus = 400;
		t.after(() => {
			tokenStatus = 200;
		});
		const rejected = await startSignIn();
		await request(`/callback/test?code=bad-code&state=${rejected.state}`, {
			cookie: rejected.cookie,
		});

		deepEqual(
			events.map(({ event, level, ip, detail }) => ({ event, level, ip, detail })),
			["state_not_found", "access_denied", "unknown", "invalid_code"].map((error) => ({
				event: "auth.failed",
				level: "warn",
				ip: CLIENT_IP,
				detail: { path: "/callback/test", status: 302, error },
			})),
		);
		const logged = JSON.stringify(events);
		for (const secret of ["stray-code", "bad-code", "private-text", denied.state]) {
			equal(logged.includes(secret), false, secret);
		}
	});

	test("counts a POST callback once, after its redirect to the GET callback", async (t) => {
		const events = captureAuditEvents(t);
		const posted = await request("/callback/test", { body: { error: "access_denied" } });
		equal(posted.status, 302);
		ok(posted.headers.get("location")?.includes("error=access_denied"));
		deepEqual(events, []);
	});

	test("records rejected requests but not anonymous session checks", async (t) => {
		const events = captureAuditEvents(t);
		equal((await request("/get-session")).status, 200);
		deepEqual(events, []);

		const { cookie } = await signIn();
		events.length = 0;
		const unauthorized = await request("/list-sessions");
		equal(unauthorized.status, 401);
		ok(await unauthorized.json());
		const crossOrigin = await request(
			"/sign-out",
			{ body: {}, cookie },
			"https://attacker.example.com",
		);
		equal(crossOrigin.status, 403);
		deepEqual(
			events.map(({ event, detail }) => ({ event, detail })),
			[
				{
					event: "auth.failed",
					detail: { path: "/list-sessions", status: 401, error: "UNAUTHORIZED" },
				},
				{
					event: "auth.failed",
					detail: { path: "/sign-out", status: 403, error: "INVALID_ORIGIN" },
				},
			],
		);
	});

	test("records rate limiting once per client and path", async (t) => {
		const events = captureAuditEvents(t);
		const limitedRequests = async (ip: string) => {
			let limited = 0;
			for (let index = 0; index < 10; index += 1) {
				const response = await request("/sign-in/social", {
					body: { provider: "test", callbackURL: "/" },
					ip,
				});
				limited += Number(response.status === 429);
			}
			return limited;
		};
		ok((await limitedRequests("192.0.2.1")) > 1);
		ok((await limitedRequests("192.0.2.2")) > 1);
		deepEqual(
			events.map(({ event, level, ip, detail }) => ({ event, level, ip, detail })),
			["192.0.2.1", "192.0.2.2"].map((ip) => ({
				event: "auth.rate_limited",
				level: "warn",
				ip,
				detail: { path: "/sign-in/social", status: 429 },
			})),
		);
	});
});
