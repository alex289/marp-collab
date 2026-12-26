import { after, afterEach, before, test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

const appUrl = "http://localhost:5173";
const authUrl = `${appUrl}/api/v1/auth`;

let tempDir: string;
let auth: typeof import("../auth.ts").auth;
let db: typeof import("../db/db.ts").db;
let profile: { sub: string; email: string; name: string; email_verified: boolean; role?: string };

const provider = createServer((request, response) => {
	response.setHeader("content-type", "application/json");
	response.end(
		JSON.stringify(
			request.url === "/token" ? { access_token: "token", token_type: "Bearer" } : profile,
		),
	);
});

before(async () => {
	tempDir = await mkdtemp(join(tmpdir(), "marp-signup-"));
	provider.listen(0, "127.0.0.1");
	await once(provider, "listening");
	const providerUrl = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`;
	Object.assign(process.env, {
		URL: appUrl,
		DATA_PATH: tempDir,
		AUTH_SECRET: "signup-policy-test-secret-at-least-32-characters",
		AUTH_RATE_LIMIT_ENABLED: "false",
		AUTH_PROVIDER_0_NAME: "Mock",
		AUTH_PROVIDER_0_CLIENT_ID: "client-id",
		AUTH_PROVIDER_0_CLIENT_SECRET: "client-secret",
		AUTH_PROVIDER_0_AUTHORIZATION_URL: `${providerUrl}/authorize`,
		AUTH_PROVIDER_0_TOKEN_URL: `${providerUrl}/token`,
		AUTH_PROVIDER_0_USER_INFO_URL: `${providerUrl}/userinfo`,
	});
	({ auth } = await import("../auth.ts"));
	({ db } = await import("../db/db.ts"));
});

afterEach(() => {
	delete process.env.AUTH_DISABLE_SIGNUP;
	delete process.env.AUTH_ALLOWED_EMAILS;
	delete process.env.AUTH_ALLOWED_EMAIL_DOMAINS;
	delete process.env.ADMIN_EMAILS;
});

after(async () => {
	provider.closeAllConnections();
	provider.close();
	db?.close();
	await rm(tempDir, { recursive: true, force: true });
});

async function signIn(email: string, role?: string) {
	profile = { sub: `sub-${email}`, email, name: "Test User", email_verified: true, role };
	const start = await auth.handler(
		new Request(`${authUrl}/sign-in/social`, {
			method: "POST",
			headers: { "content-type": "application/json", origin: appUrl },
			body: JSON.stringify({ provider: "0", callbackURL: "/", errorCallbackURL: "/login" }),
		}),
	);
	equal(start.status, 200, await start.clone().text());
	const { url } = (await start.json()) as { url: string };
	const state = new URL(url).searchParams.get("state");
	ok(state);
	const callback = await auth.handler(
		new Request(`${authUrl}/callback/0?${new URLSearchParams({ code: "code", state })}`, {
			headers: {
				cookie: start.headers
					.getSetCookie()
					.map((cookie) => cookie.split(";")[0])
					.join("; "),
			},
		}),
	);
	equal(callback.status, 302, await callback.clone().text());
	const location = new URL(callback.headers.get("location") ?? "", appUrl);
	return {
		path: location.pathname,
		error: location.searchParams.get("error"),
		hasSession: callback.headers.getSetCookie().some((cookie) => /session_token=[^;]/.test(cookie)),
	};
}

function countRows(table: "user" | "account" | "session") {
	return (db.prepare(`select count(*) as count from ${table}`).get() as { count: number }).count;
}

async function assertSignedIn(email: string, role?: string) {
	const { path, error, hasSession } = await signIn(email, role);
	equal(error, null);
	equal(path, "/");
	equal(hasSession, true);
}

async function assertRejected(email: string) {
	const rowsBefore = [countRows("user"), countRows("account"), countRows("session")].join();
	const { path, error, hasSession } = await signIn(email);
	equal(path, "/login");
	equal(error, "signup_disabled");
	equal(hasSession, false);
	equal([countRows("user"), countRows("account"), countRows("session")].join(), rowsBefore);
}

test("allows new users without a policy", async () => {
	await assertSignedIn("default@anywhere.test");
});

test("blocks new users but not existing ones when sign-ups are disabled", async () => {
	await assertSignedIn("existing@anywhere.test");
	process.env.AUTH_DISABLE_SIGNUP = "true";
	await assertRejected("new@anywhere.test");
	await assertSignedIn("existing@anywhere.test");
});

test("lets an existing user link a provider when sign-ups are disabled", async () => {
	const now = new Date().toISOString();
	db.prepare(
		"insert into user (id,name,email,emailVerified,createdAt,updatedAt) values (?,?,?,1,?,?)",
	).run("unlinked", "Unlinked", "unlinked@anywhere.test", now, now);
	process.env.AUTH_DISABLE_SIGNUP = "true";
	await assertSignedIn("unlinked@anywhere.test");
});

test("applies the allowlists to new users only", async () => {
	await assertSignedIn("outside@anywhere.test");
	process.env.AUTH_ALLOWED_EMAILS = "guest@partner.test";
	process.env.AUTH_ALLOWED_EMAIL_DOMAINS = "@Example.com";
	await assertRejected("new@evil-example.com");
	await assertRejected("other@partner.test");
	await assertSignedIn("New@Example.com");
	await assertSignedIn("guest@partner.test");
	await assertSignedIn("outside@anywhere.test");
});

test("a new user's role depends only on ADMIN_EMAILS", async () => {
	process.env.ADMIN_EMAILS = "boss@roles.test";
	await assertSignedIn("Boss@Roles.test");
	await assertSignedIn("other@roles.test", "admin");
	deepEqual(
		db.prepare("select email, role from user where email like '%@roles.test' order by email").all(),
		[
			{ email: "boss@roles.test", role: "admin" },
			{ email: "other@roles.test", role: "user" },
		],
	);
});

test("ADMIN_EMAILS does not bypass the sign-up policy", async () => {
	process.env.ADMIN_EMAILS = "boss@blocked.test";
	process.env.AUTH_DISABLE_SIGNUP = "true";
	await assertRejected("boss@blocked.test");
});
