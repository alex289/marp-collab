import { test, expect, type BrowserContext, type Page } from "@playwright/test";
import { APP_URL } from "../test-environment.ts";

const PIXEL = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";

// The main suite signs out the shared setup session. Use a fresh session per test.
test.use({ storageState: { cookies: [], origins: [] } });
test.beforeEach(async ({ page }) => {
	await page.goto("/login");
	await expect(page).toHaveURL("/");
});

async function openNewDeck(page: Page, name: string) {
	const response = await page.request.post("/api/v1/projects", {
		data: { name },
		headers: { Origin: APP_URL },
	});
	await expect(response).toBeOK();
	const { projectId } = (await response.json()) as { projectId: string };
	await page.goto(`/presentations/${projectId}`);
	await expect(page.getByLabel("Connected", { exact: true })).toBeVisible();
	await expect(page.locator(".cm-content")).toHaveAttribute("contenteditable", "true");
	return projectId;
}

async function controlCollabSockets(context: BrowserContext) {
	let blocked = false;
	const sockets = new Set<() => void>();
	await context.routeWebSocket("**/api/v1/collab", (ws) => {
		if (blocked) {
			void ws.close({ code: 4000 });
			return;
		}
		const server = ws.connectToServer();
		const drop = () => {
			void ws.close({ code: 4000 });
			void server.close();
		};
		sockets.add(drop);
		ws.onClose(() => {
			sockets.delete(drop);
			void server.close();
		});
	});
	return {
		drop() {
			blocked = true;
			for (const drop of sockets) {
				drop();
			}
		},
		restore() {
			blocked = false;
		},
	};
}

async function present(page: Page) {
	await page.getByRole("button", { name: "Present", exact: true }).click();
	await expect(page.getByRole("button", { name: "End presentation" })).toBeVisible();
}

test("an untouched deck keeps its content after a reconnect", async ({ page, context }) => {
	const collab = await controlCollabSockets(context);
	await openNewDeck(page, "Reconnect untouched deck");
	const editor = page.locator(".cm-content");
	const before = await editor.innerText();

	collab.drop();
	await expect(page.getByLabel("Connected", { exact: true })).toHaveCount(0);
	// The server unloads the document once its last client is gone.
	await page.waitForTimeout(500);
	collab.restore();

	await expect(page.getByLabel("Connected", { exact: true })).toBeVisible({ timeout: 15_000 });
	await expect(editor).toHaveAttribute("contenteditable", "true");
	expect(await editor.innerText()).toBe(before);
});

test("the editor stays open with its undo history while offline", async ({ page, context }) => {
	await openNewDeck(page, "Offline editor");
	const editor = page.locator(".cm-content");
	await editor.fill("# First");
	await page.waitForTimeout(700);
	await editor.press("ControlOrMeta+End");
	await page.keyboard.type(" and second");
	await expect(editor).toHaveText("# First and second");

	await context.setOffline(true);
	await expect(page.getByText("You are offline")).toBeVisible();
	await expect(editor).toHaveText("# First and second");
	await context.setOffline(false);

	await expect(page.getByText("You are offline")).toHaveCount(0);
	await expect(page.getByLabel("Connected", { exact: true })).toBeVisible({ timeout: 15_000 });
	await expect(editor).toHaveAttribute("contenteditable", "true");
	await editor.press("ControlOrMeta+z");
	await expect(editor).toHaveText("# First");
});

test("ending a presentation while the server is unreachable returns to the editor", async ({
	page,
}) => {
	await openNewDeck(page, "End while unreachable");
	await present(page);
	await page.route("**/api/v1/**", (route) => route.abort());
	await page.keyboard.press("Escape");
	await expect(page).not.toHaveURL(/mode=present/);
	await expect(page).toHaveURL(/\/presentations\//);
	await expect(page.locator(".cm-content")).toBeVisible();
});

test("editing one slide leaves the slide on screen untouched", async ({ page, context }) => {
	await openNewDeck(page, "Edit while presenting");
	const deck = (second: string) => `# One\n\n![](${PIXEL})\n\n---\n\n# ${second}`;
	await page.locator(".cm-content").fill(deck("Two"));
	await expect(
		page.frameLocator('iframe[title="Marp preview"]').getByRole("heading", { name: "Two" }),
	).toBeAttached();

	const peer = await context.newPage();
	await peer.goto(page.url());
	await expect(peer.locator(".cm-content")).toContainText("# Two");
	await page.bringToFront();
	await present(page);

	const frame = page.frameLocator('iframe[title="Presentation"]');
	const image = frame.locator("section img").first();
	await expect(image).toBeVisible();
	const original = await image.elementHandle();

	await peer.locator(".cm-content").fill(deck("Changed"));
	await expect(frame.locator("h1", { hasText: "Changed" })).toBeAttached();
	expect(await original!.evaluate((element) => element.isConnected)).toBe(true);

	await peer.locator(".cm-content").fill(`${deck("Changed")}\n\n---\n\n# Three`);
	await expect(frame.locator("h1")).toHaveText(["One", "Changed", "Three"]);
	await peer.locator(".cm-content").fill(`${deck("Inserted")}\n\n---\n\n# Changed`);
	await expect(frame.locator("h1")).toHaveText(["One", "Inserted", "Changed"]);
	await peer.locator(".cm-content").fill(deck("Changed"));
	await expect(frame.locator("h1")).toHaveText(["One", "Changed"]);
	expect(await original!.evaluate((element) => element.isConnected)).toBe(true);
	await expect(image).toBeVisible();
});

test("a failed theme reload keeps the current theme and retries", async ({ page }) => {
	const projectId = await openNewDeck(page, "Theme reload failure");
	const upload = (name: string, content: string) =>
		page.request.post(`/api/v1/projects/${projectId}/files/upload`, {
			multipart: { file: { name, mimeType: "text/css", buffer: Buffer.from(content) } },
			headers: { Origin: APP_URL },
		});
	await expect(
		await upload("brand.css", "/* @theme brand */\nsection { background: rgb(1, 2, 3); }"),
	).toBeOK();
	await page.locator(".cm-content").fill("---\ntheme: brand\n---\n\n# Branded");
	await present(page);
	const slide = page.frameLocator('iframe[title="Presentation"]').locator("section").first();
	await expect(slide).toHaveCSS("background-color", "rgb(1, 2, 3)");

	let failures = 0;
	await page.route("**/files/brand.css*", async (route) => {
		failures += 1;
		await route.abort();
	});
	await expect(
		await upload("brand.css", "/* @theme brand */\nsection { background: rgb(4, 5, 6); }"),
	).toBeOK();
	await expect.poll(() => failures).toBeGreaterThan(0);
	await page.waitForTimeout(500);
	await expect(slide).toHaveCSS("background-color", "rgb(1, 2, 3)");

	await page.unroute("**/files/brand.css*");
	await expect(slide).toHaveCSS("background-color", "rgb(4, 5, 6)", { timeout: 10_000 });
});

test("logging out reaches the login page when the next session check fails", async ({ page }) => {
	await openNewDeck(page, "Logout");
	await page.route("**/api/v1/auth/get-session*", (route) => route.fulfill({ status: 500 }));
	await page.getByRole("button", { name: "Logout" }).click();
	await expect(page.getByRole("button", { name: "Sign in with Mock" })).toBeVisible();
	await expect(page).toHaveURL(/\/login/);
});

test("a failed logout keeps the user signed in and says so", async ({ page }) => {
	await openNewDeck(page, "Failed logout");
	await page.route("**/api/v1/auth/sign-out*", (route) => route.fulfill({ status: 500 }));
	await page.getByRole("button", { name: "Logout" }).click();
	await expect(page.getByText("Could not log out")).toBeVisible();
	await expect(page).toHaveURL(/\/presentations\//);
});

test("a slide image that failed loads on the next edit without rebuilding the slide", async ({
	page,
}) => {
	const projectId = await openNewDeck(page, "Failed image");
	const upload = await page.request.post(`/api/v1/projects/${projectId}/files/upload`, {
		multipart: {
			file: {
				name: "photo.gif",
				mimeType: "image/gif",
				buffer: Buffer.from(PIXEL.split(",")[1]!, "base64"),
			},
		},
		headers: { Origin: APP_URL },
	});
	await expect(upload).toBeOK();
	await page.route("**/photo.gif*", (route) => route.abort());
	const editor = page.locator(".cm-content");
	await editor.fill("# One\n\n![](photo.gif)\n\n---\n\n# Two");
	const image = page.frameLocator('iframe[title="Marp preview"]').locator("section img");
	const width = () => image.evaluate((element: HTMLImageElement) => element.naturalWidth);
	const complete = () => image.evaluate((element: HTMLImageElement) => element.complete);
	await expect.poll(complete).toBe(true);
	expect(await width()).toBe(0);
	const original = await image.elementHandle();

	await page.unroute("**/photo.gif*");
	await editor.press("ControlOrMeta+End");
	await page.keyboard.type("!");
	await expect.poll(width).toBe(1);
	expect(await original!.evaluate((element) => element.isConnected)).toBe(true);
});

test("typing after uploading a CRLF deck keeps the text in place", async ({ page }) => {
	const projectId = await openNewDeck(page, "CRLF upload");
	const response = await page.request.post(`/api/v1/projects/${projectId}/files/upload`, {
		multipart: {
			file: {
				name: "presentation.md",
				mimeType: "text/markdown",
				buffer: Buffer.from("one\r\ntwo\r\nthree\r\nfour"),
			},
		},
		headers: { Origin: APP_URL },
	});
	await expect(response).toBeOK();
	const editor = page.locator(".cm-content");
	await expect(editor).toContainText("four");
	await editor.press("ControlOrMeta+End");
	await page.keyboard.type("XYZ");
	await expect
		.poll(async () =>
			(await page.request.get(`/api/v1/projects/${projectId}/files/presentation.md`)).text(),
		)
		.toBe("one\ntwo\nthree\nfourXYZ");
});
