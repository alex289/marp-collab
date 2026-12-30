import { deepStrictEqual, strictEqual } from "node:assert";
import { describe, test } from "node:test";
import {
	checkSignup,
	loadAuthConfig,
	loadAuthIpAddressConfig,
	loadSignupPolicy,
} from "./config.ts";

describe("auth client IP config", () => {
	test("keeps Better Auth defaults when settings are blank", () => {
		deepStrictEqual(
			loadAuthIpAddressConfig({ AUTH_IP_ADDRESS_HEADER: " ", AUTH_TRUSTED_PROXIES: " , " }),
			{ ipAddressHeaders: undefined, trustedProxies: undefined },
		);
	});

	test("configures the proxy header and trusted hops from environment", () => {
		deepStrictEqual(
			loadAuthIpAddressConfig({
				AUTH_IP_ADDRESS_HEADER: " X-Real-IP ",
				AUTH_TRUSTED_PROXIES: "192.0.2.10, 2001:db8::/64, ",
			}),
			{ ipAddressHeaders: ["x-real-ip"], trustedProxies: ["192.0.2.10", "2001:db8::/64"] },
		);
	});
});

describe("auth provider config", () => {
	const providerCredentials = {
		AUTH_PROVIDER_0_NAME: "Mock",
		AUTH_PROVIDER_0_CLIENT_ID: "client-id",
		AUTH_PROVIDER_0_CLIENT_SECRET: "client-secret",
	};

	test("loads manual OAuth endpoint URLs from environment", () => {
		const {
			providers: [provider],
		} = loadAuthConfig({
			...providerCredentials,
			AUTH_PROVIDER_0_AUTHORIZATION_URL: "http://127.0.0.1:8091/authorize",
			AUTH_PROVIDER_0_TOKEN_URL: "http://host.docker.internal:8091/token",
			AUTH_PROVIDER_0_USER_INFO_URL: "http://host.docker.internal:8091/userinfo",
		});

		strictEqual(provider?.providerId, "0");
		strictEqual(provider?.authorizationUrl, "http://127.0.0.1:8091/authorize");
		strictEqual(provider?.tokenUrl, "http://host.docker.internal:8091/token");
		strictEqual(provider?.userInfoUrl, "http://host.docker.internal:8091/userinfo");
		strictEqual(provider?.name, "Mock");
	});

	test("uses id with sub fallback as account subject for manual OAuth endpoints", async () => {
		const {
			providers: [provider],
		} = loadAuthConfig({
			...providerCredentials,
			AUTH_PROVIDER_0_AUTHORIZATION_URL: "http://127.0.0.1:8091/authorize",
			AUTH_PROVIDER_0_TOKEN_URL: "http://host.docker.internal:8091/token",
		});

		const tokens = { accessToken: "token" };
		strictEqual(
			await provider?.accountSubject?.({
				tokens,
				profile: { id: "id-1", sub: "sub-1", emailVerified: true },
			}),
			"id-1",
		);
		strictEqual(
			await provider?.accountSubject?.({
				tokens,
				profile: { sub: "sub-1", emailVerified: true },
			}),
			"sub-1",
		);
	});

	test("keeps Better Auth's verified sub for discovery providers", () => {
		const {
			providers: [provider],
		} = loadAuthConfig({
			...providerCredentials,
			AUTH_PROVIDER_0_DISCOVERY_URL: "http://127.0.0.1:8091/.well-known/openid-configuration",
		});

		strictEqual(provider?.accountSubject, undefined);
	});

	test("exposes public names only for configured providers", () => {
		const { providers, publicProviderInfo, providerSummaries } = loadAuthConfig({
			...providerCredentials,
			AUTH_PROVIDER_0_DISCOVERY_URL: "http://127.0.0.1:8091/.well-known/openid-configuration",
			AUTH_PROVIDER_1_NAME: "Incomplete",
			AUTH_PROVIDER_1_CLIENT_ID: "client-id",
			AUTH_PROVIDER_2_NAME: "Manual",
			AUTH_PROVIDER_2_CLIENT_ID: "client-id-2",
			AUTH_PROVIDER_2_CLIENT_SECRET: "client-secret-2",
			AUTH_PROVIDER_2_AUTHORIZATION_URL: "http://127.0.0.1:8092/authorize",
			AUTH_PROVIDER_2_TOKEN_URL: "http://127.0.0.1:8092/token",
		});

		deepStrictEqual(
			providers.map(({ providerId }) => providerId),
			["0", "2"],
		);
		deepStrictEqual(publicProviderInfo, [
			{ id: "0", name: "Mock" },
			{ id: "2", name: "Manual" },
		]);
		deepStrictEqual(providerSummaries, [
			{ id: "0", name: "Mock", type: "oidc" },
			{ id: "2", name: "Manual", type: "oauth" },
		]);
	});
});

describe("signup policy", () => {
	function isAllowed(env: NodeJS.ProcessEnv, email: string | null | undefined) {
		return checkSignup(loadSignupPolicy(env), email).allowed;
	}

	test("allows every signup by default and when the settings are blank", () => {
		const blank = {
			AUTH_DISABLE_SIGNUP: "",
			AUTH_ALLOWED_EMAILS: " , ",
			AUTH_ALLOWED_EMAIL_DOMAINS: " ,, ",
		};
		for (const env of [{}, blank, { AUTH_DISABLE_SIGNUP: "false" }]) {
			strictEqual(isAllowed(env, "anyone@example.com"), true);
			strictEqual(isAllowed(env, "malformed"), true);
		}
	});

	test("blocks every signup when disabled, even for allowlisted addresses", () => {
		for (const value of ["true", " TRUE "]) {
			const env = {
				AUTH_DISABLE_SIGNUP: value,
				AUTH_ALLOWED_EMAILS: "ada@example.com",
				AUTH_ALLOWED_EMAIL_DOMAINS: "example.com",
			};
			strictEqual(isAllowed(env, "ada@example.com"), false);
			strictEqual(isAllowed({ AUTH_DISABLE_SIGNUP: value }, "ada@example.com"), false);
		}
	});

	test("matches exact emails ignoring case, whitespace and empty entries", () => {
		const env = { AUTH_ALLOWED_EMAILS: " Ada@Example.com ,, grace@example.org," };
		strictEqual(isAllowed(env, "ada@example.com"), true);
		strictEqual(isAllowed(env, "GRACE@EXAMPLE.ORG"), true);
		strictEqual(isAllowed(env, "bob@example.com"), false);
		strictEqual(isAllowed(env, "xada@example.com"), false);
		strictEqual(isAllowed(env, "ada@example.com.evil.test"), false);
	});

	test("matches domains ignoring case, whitespace, a leading @ and empty entries", () => {
		const env = { AUTH_ALLOWED_EMAIL_DOMAINS: " @Example.com ,, example.ORG,@" };
		strictEqual(isAllowed(env, "ada@example.com"), true);
		strictEqual(isAllowed(env, "Ada@EXAMPLE.COM"), true);
		strictEqual(isAllowed(env, "grace@example.org"), true);
		strictEqual(isAllowed(env, "grace@example.net"), false);
	});

	test("does not match lookalike domains or subdomains", () => {
		const env = { AUTH_ALLOWED_EMAIL_DOMAINS: "example.com" };
		for (const domain of [
			"evil-example.com",
			"evilexample.com",
			"sub.example.com",
			"example.com.evil.test",
			"example.co",
		]) {
			strictEqual(isAllowed(env, `ada@${domain}`), false, domain);
		}
	});

	test("allows an address that matches either allowlist", () => {
		const env = {
			AUTH_ALLOWED_EMAILS: "guest@partner.test",
			AUTH_ALLOWED_EMAIL_DOMAINS: "example.com",
		};
		strictEqual(isAllowed(env, "guest@partner.test"), true);
		strictEqual(isAllowed(env, "ada@example.com"), true);
		strictEqual(isAllowed(env, "other@partner.test"), false);
	});

	test("denies malformed emails while an allowlist is active", () => {
		const env = {
			AUTH_ALLOWED_EMAILS: "example.com, @example.com, ada@evil.test@example.com",
			AUTH_ALLOWED_EMAIL_DOMAINS: "example.com",
		};
		for (const email of [
			undefined,
			null,
			"",
			"example.com",
			"@example.com",
			"ada@",
			"@",
			"ada@@example.com",
			"ada@evil.test@example.com",
			"ada @example.com",
		]) {
			strictEqual(isAllowed(env, email), false, String(email));
		}
	});

	test("reports the reason and domain but not the address", () => {
		const policy = loadSignupPolicy({ AUTH_ALLOWED_EMAIL_DOMAINS: "example.com" });
		deepStrictEqual(checkSignup(policy, "ada@evil.test"), {
			allowed: false,
			reason: "email_not_allowed",
			emailDomain: "evil.test",
		});
		deepStrictEqual(checkSignup(policy, "ada"), {
			allowed: false,
			reason: "malformed_email",
			emailDomain: undefined,
		});
	});
});
