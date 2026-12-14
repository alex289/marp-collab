import { test, expect } from "@playwright/test";
import { APP_URL } from "../test-environment.ts";

test.use({ storageState: { cookies: [], origins: [] } });

test.describe("security headers", () => {
	test("are present on every response", async ({ request }) => {
		const response = await request.get("/api/v1/health");
		const h = response.headers();

		expect(h["x-content-type-options"]).toBe("nosniff");
		expect(h["x-frame-options"]).toBe("SAMEORIGIN");
		expect(h["referrer-policy"]).toBe("no-referrer");
		expect(h["cross-origin-opener-policy"]).toBe("same-origin");
		expect(h["cross-origin-resource-policy"]).toBe("same-origin");
		expect(h["x-powered-by"]).toBeUndefined();
		expect(h["x-robots-tag"]).toBe("noindex, nofollow, noarchive");
	});
});

test.describe("content security policy", () => {
	test("gives the app shell a fresh script nonce", async ({ request }) => {
		const first = await request.get("/");
		const second = await request.get("/presentations/does-not-exist");
		const firstNonce = /'nonce-([^']+)'/.exec(
			first.headers()["content-security-policy"] ?? "",
		)?.[1];
		const secondNonce = /'nonce-([^']+)'/.exec(
			second.headers()["content-security-policy"] ?? "",
		)?.[1];

		expect(firstNonce).toBeTruthy();
		expect(secondNonce).toBeTruthy();
		expect(firstNonce).not.toBe(secondNonce);
		expect(await first.text()).toContain(`nonce="${firstNonce}"`);
		expect(first.headers()["cache-control"]).toBe("no-store");
	});

	test("blocks inline scripts without the nonce", async ({ page }) => {
		// Skip the automatic redirect to the only sign-in provider.
		await page.goto("/login?autoSignIn=false");
		const ran = await page.evaluate(() => {
			const script = document.createElement("script");
			script.textContent = "window.__cspProbe = true;";
			document.head.append(script);
			return (window as unknown as { __cspProbe?: boolean }).__cspProbe === true;
		});
		expect(ran).toBe(false);
	});
});

test.describe("protected API routes require authentication", () => {
	test("GET /api/v1/projects returns 401", async ({ request }) => {
		expect((await request.get("/api/v1/projects")).status()).toBe(401);
	});
	test("POST /api/v1/projects returns 401", async ({ request }) => {
		expect(
			(
				await request.post("/api/v1/projects", {
					data: { foo: "bar" },
					headers: { Origin: APP_URL },
				})
			).status(),
		).toBe(401);
	});
});
