import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { APP_URL, AUTH_STATE_PATH } from "../test-environment.ts";

const { version: APP_VERSION } = JSON.parse(
	readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
) as { version: string };

const PRESENTATION_NAME = "E2E Test Presentation";
const MARKDOWN_FILE_NAME = "slides.md";
const CSS_FILE_NAME = "custom.css";
const FOLDER_NAME = "assets";

async function waitForSidebar(page: Page) {
	await expect(page.getByRole("button", { name: "presentation.md" })).toBeVisible({
		timeout: 10_000,
	});
}

async function fillPresentationName(page: Page, name: string) {
	await page.getByRole("textbox", { name: "Name" }).fill(name);
}

async function createPresentation(page: Page, name: string, template?: "default" | "whs") {
	await page.getByRole("button", { name: "Create Presentation" }).click();
	await fillPresentationName(page, name);
	await page.getByRole("button", { name: "Continue" }).click();
	if (template === "whs") {
		await page.getByRole("button", { name: "Westfälische Hochschule" }).click();
	}
	await page.getByRole("button", { name: "Create" }).click();
	await expect(page.getByRole("dialog")).not.toBeVisible();
}

async function seedPresentation(page: Page, name: string) {
	const project = await page.request.post("/api/v1/projects", {
		data: { name },
		headers: { Origin: APP_URL },
	});
	await expect(project).toBeOK();
	const { projectId } = (await project.json()) as { projectId: string };
	return projectId;
}

async function openNewPresentation(page: Page, name: string) {
	const projectId = await seedPresentation(page, name);
	await page.goto(`/presentations/${projectId}`);
	return projectId;
}

async function fillNewFileName(page: Page, fileName: string) {
	await page.getByRole("textbox", { name: "File name" }).fill(fileName);
}

async function dropFileOnSidebarButton(
	page: Page,
	buttonName: string,
	file: { name: string; mimeType: string; content: string },
) {
	await page.getByRole("button", { name: buttonName }).evaluate((element, droppedFile) => {
		const dataTransfer = new DataTransfer();
		dataTransfer.items.add(
			new File([droppedFile.content], droppedFile.name, { type: droppedFile.mimeType }),
		);

		element.dispatchEvent(
			new DragEvent("dragover", {
				bubbles: true,
				cancelable: true,
				dataTransfer,
			}),
		);
		element.dispatchEvent(
			new DragEvent("drop", {
				bubbles: true,
				cancelable: true,
				dataTransfer,
			}),
		);
	}, file);
}

async function dropFileOnEditorLine(
	page: Page,
	lineText: string,
	file: { name: string; mimeType: string; content: string },
) {
	const line = page.locator(".cm-line").filter({ hasText: lineText });
	await expect(line).toBeVisible();
	await line.evaluate((element, droppedFile) => {
		const rect = element.getBoundingClientRect();
		const dataTransfer = new DataTransfer();
		dataTransfer.items.add(
			new File([droppedFile.content], droppedFile.name, { type: droppedFile.mimeType }),
		);
		const eventOptions = {
			bubbles: true,
			cancelable: true,
			clientX: rect.left + 4,
			clientY: rect.top + rect.height / 2,
			dataTransfer,
		};

		element.dispatchEvent(new DragEvent("dragover", eventOptions));
		element.dispatchEvent(new DragEvent("drop", eventOptions));
	}, file);
}

async function pasteFileInEditor(
	page: Page,
	file: { name: string; mimeType: string; content: string },
) {
	await page.locator(".cm-content").evaluate((element, pastedFile) => {
		const clipboardData = new DataTransfer();
		clipboardData.items.add(
			new File([pastedFile.content], pastedFile.name, { type: pastedFile.mimeType }),
		);
		element.dispatchEvent(
			new ClipboardEvent("paste", {
				bubbles: true,
				cancelable: true,
				clipboardData,
			}),
		);
	}, file);
}

async function clickSidebarDelete(
	page: Page,
	itemName: string,
	kind: "Delete file" | "Delete folder",
) {
	const menuItem = page.locator('[data-sidebar="menu-item"]').filter({
		has: page.getByRole("button", { name: itemName }),
	});
	// Hover the item button directly so both group-hover and peer-hover CSS fire
	await menuItem.getByRole("button", { name: itemName }).hover();
	await menuItem.getByRole("button", { name: kind, exact: true }).click();
}

async function clickSidebarRename(
	page: Page,
	itemName: string,
	kind: "Rename file" | "Rename folder",
) {
	const menuItem = page.locator('[data-sidebar="menu-item"]').filter({
		has: page.getByRole("button", { name: itemName }),
	});
	await menuItem.getByRole("button", { name: itemName }).hover();
	await menuItem.getByRole("button", { name: kind, exact: true }).click();
}

async function getPreviewImageReference(page: Page) {
	// The sandbox gives the iframe an opaque origin, so access its DOM through frameLocator.
	const previewFrame = page.frameLocator('iframe[title="Marp preview"]');
	const image = previewFrame.locator("img, image").first();
	if ((await image.count()) === 0) {
		return "";
	}
	return await image.evaluate((el: Element) => {
		if (el instanceof HTMLImageElement) {
			return el.getAttribute("src") || el.src;
		}
		if (el instanceof SVGImageElement) {
			return (
				el.href.baseVal ||
				el.getAttribute("href") ||
				el.getAttributeNS("http://www.w3.org/1999/xlink", "href") ||
				el.getAttribute("xlink:href") ||
				""
			);
		}
		return el.getAttribute("href") ?? el.getAttribute("xlink:href") ?? "";
	});
}

async function getPreviewSectionBackground(page: Page) {
	const previewFrame = page.frameLocator('iframe[title="Marp preview"]');
	return await previewFrame
		.locator("section")
		.first()
		.evaluate((section) => window.getComputedStyle(section).backgroundColor);
}

async function getPreviewSlideMetrics(page: Page) {
	// Measure the outer iframe and its slide separately because the sandbox isolates their DOMs.
	const iframeBox = await page.locator('iframe[title="Marp preview"]').boundingBox();
	const previewFrame = page.frameLocator('iframe[title="Marp preview"]');
	const slideBox = await previewFrame
		.locator("svg[data-marpit-svg], section")
		.first()
		.boundingBox();

	return {
		iframeWidth: iframeBox?.width ?? 0,
		slideWidth: slideBox?.width ?? 0,
	};
}

// Slide frames inherit the app's CSP, so a blocked script there fails silently.
const cspViolations: string[] = [];

test.beforeEach(({ context }) => {
	cspViolations.length = 0;
	const watch = (page: Page) => {
		page.on("console", (message) => {
			if (message.type() === "error" && /Content Security Policy/i.test(message.text())) {
				cspViolations.push(message.text());
			}
		});
	};
	context.pages().forEach(watch);
	context.on("page", watch);
});

test.afterEach(() => {
	expect(cspViolations).toEqual([]);
});

test.describe("Dashboard", () => {
	test("shows empty state on a fresh account", async ({ page }) => {
		await page.goto("/");

		await expect(page.getByRole("heading", { name: "Presentations", exact: true })).toBeVisible();
		await expect(page.getByText("No presentations yet")).toBeVisible();
		await expect(page.getByRole("button", { name: "Create Presentation" })).toBeVisible();
		await expect(page.getByText(`Marp Collab v${APP_VERSION}`)).toBeVisible();
	});

	test("shows shared presentations alongside owned decks and searches both", async ({ page }) => {
		const date = "2026-01-01T12:00:00Z";
		await page.route("**/api/v1/projects", (route) =>
			route.fulfill({
				json: {
					folders: [{ id: "training", name: "Training", parentId: null }],
					projects: [
						{
							id: "opening",
							name: "Opening keynote",
							folderId: null,
							createdAt: date,
							updatedAt: date,
						},
					],
					sharedProjects: [
						{
							projectId: "design",
							projectName: "Design review",
							ownerName: "Sam",
							projectCreatedAt: date,
							updatedAt: date,
						},
					],
				},
			}),
		);
		await page.goto("/");
		await expect(page.getByRole("heading", { name: "My presentations" })).toBeVisible();
		const shared = page.getByRole("heading", { name: "Shared with me" });
		await expect(shared).toBeVisible();
		await expect(page.getByText("Shared by Sam")).toBeVisible();
		const search = page.getByRole("searchbox", { name: "Search presentations" });
		await search.fill("design");
		await expect(page.getByText("Opening keynote")).toHaveCount(0);
		await expect(page.getByText("Design review")).toBeVisible();
		await expect(page.getByText("No presentations match your search")).toHaveCount(0);
		await page.getByRole("button", { name: "Table view" }).click();
		await expect(page.getByRole("table", { name: "Shared presentations" })).toContainText(
			"Design review",
		);
		await search.fill("absent");
		await expect(shared).toHaveCount(0);
		await expect(page.getByText("No presentations match your search")).toBeVisible();
		await search.clear();
		await page.getByRole("link", { name: "Training", exact: true }).click();
		await expect(page.getByText("This folder is empty")).toBeVisible();
		await expect(shared).toHaveCount(0);
	});

	test("opens subfolders and moves a presentation through the breadcrumbs", async ({ page }) => {
		const parent = "Training";
		const child = "Exercises";
		const project = "Practice Deck";
		const navigation = page.getByRole("navigation", { name: "Presentation folders" });
		const projectLink = page.getByRole("link", { name: `Open ${project}`, exact: true });

		await page.goto("/");
		for (const name of [parent, child]) {
			await page.getByRole("button", { name: "New folder", exact: true }).click();
			await page.getByLabel("Folder name").fill(name);
			await page.getByRole("button", { name: "Create folder", exact: true }).click();
			if (name === parent) {
				await page.getByRole("link", { name: parent, exact: true }).click();
				await expect(navigation.getByText(parent, { exact: true })).toBeVisible();
			}
		}
		await createPresentation(page, project);
		await expect(page).toHaveURL(/\/presentations\/.+/);
		await page.getByRole("link", { name: "Back to presentations" }).click();

		const childLink = page.getByRole("link", { name: child, exact: true });
		await projectLink.dragTo(childLink);
		await expect(projectLink).toHaveCount(0);
		const search = page.getByRole("searchbox", { name: "Search presentations" });
		await search.fill(project);
		await expect(projectLink).toBeVisible();
		await expect(page.getByText(`${parent} / ${child}`, { exact: true })).toBeVisible();
		await search.fill(child);
		await expect(
			page.getByRole("link", { name: `${parent} / ${child}`, exact: true }),
		).toBeVisible();
		await search.clear();
		await childLink.click();
		await expect(navigation.getByText(child, { exact: true })).toBeVisible();
		await page.reload();
		await expect(projectLink).toBeVisible();
		await test.info().attach("Inside a nested folder", {
			body: await page.screenshot({ animations: "disabled" }),
			contentType: "image/png",
		});

		const parentBreadcrumb = navigation.getByRole("link", { name: parent, exact: true });
		await expect(page.getByRole("link", { name: `Up to ${parent}`, exact: true })).toBeVisible();
		await projectLink.dragTo(parentBreadcrumb);
		await expect(projectLink).toHaveCount(0);
		await page.getByRole("link", { name: `Up to ${parent}`, exact: true }).click();
		await expect(projectLink).toBeVisible();
		await expect(
			page.getByRole("link", { name: "Up to All presentations", exact: true }),
		).toBeVisible();
		await page.getByRole("button", { name: `Move ${project}`, exact: true }).click();
		await page.getByRole("combobox", { name: "Destination folder" }).click();
		await expect(page.getByRole("option")).toHaveText([
			"Presentations (top level)",
			parent,
			`${parent} / ${child}`,
		]);
		await page.keyboard.press("Escape");
		await page.keyboard.press("Escape");
		await page.getByRole("button", { name: "All presentations", exact: true }).click();
		await expect(page.getByRole("link", { name: parent, exact: true })).toBeVisible();
	});

	test("organizes presentations with folders", async ({ page }) => {
		const presentation = "Opening Keynote";
		const newPresentation = "Workshop Slides";
		const folder = "Workshops";
		const renamedFolder = "Conference 2026";
		const folderLink = page.getByRole("link", { name: renamedFolder, exact: true });
		const projectLink = page.getByRole("link", { name: `Open ${presentation}`, exact: true });
		const folderNavigation = page.getByRole("navigation", { name: "Presentation folders" });

		await page.goto("/");
		await createPresentation(page, presentation);
		await expect(page).toHaveURL(/\/presentations\/.+/);
		await page.goto("/");

		await page.getByRole("button", { name: "New folder", exact: true }).click();
		await page.getByLabel("Folder name").fill(folder);
		await page.getByRole("button", { name: "Create folder", exact: true }).click();
		const originalFolderLink = page.getByRole("link", { name: folder, exact: true });
		await expect(originalFolderLink).toBeVisible();

		await page.route(
			"**/api/v1/projects/*/folder",
			(route) => route.fulfill({ status: 404, json: { error: "Folder not found" } }),
			{ times: 1 },
		);
		await projectLink.dragTo(originalFolderLink);
		await expect(page.getByText("Could not move presentation")).toBeVisible();
		await expect(projectLink).toBeVisible();
		await projectLink.dragTo(originalFolderLink);
		await expect(projectLink).toHaveCount(0);
		await expect(page.getByText("Could not move presentation")).toBeHidden();

		await page.getByRole("button", { name: `Rename folder ${folder}`, exact: true }).click();
		await page.getByLabel("Folder name").fill(renamedFolder);
		await page.getByRole("button", { name: "Rename folder", exact: true }).click();
		await expect(folderLink).toBeVisible();

		const search = page.getByRole("searchbox", { name: "Search presentations" });
		await search.fill("Opening Keynote");
		await expect(projectLink).toBeVisible();
		await expect(page.getByText(renamedFolder, { exact: true })).toBeVisible();
		await search.clear();
		await folderLink.click();
		await expect(folderNavigation.getByText(renamedFolder)).toBeVisible();
		await page.getByRole("button", { name: "Create Presentation" }).click();
		await expect(page.getByRole("dialog")).toBeVisible();
		await page.goBack();
		await expect(folderLink).toBeVisible();
		await expect(page.getByRole("dialog")).toBeHidden();
		await folderLink.click();
		await expect(folderNavigation.getByText(renamedFolder)).toBeVisible();
		await page.reload();
		await expect(projectLink).toBeVisible();

		await createPresentation(page, newPresentation);
		await expect(page).toHaveURL(/\/presentations\/.+/);
		await page.getByRole("link", { name: "Back to presentations" }).click();
		await expect(folderNavigation.getByText(renamedFolder)).toBeVisible();
		await expect(page.getByRole("link", { name: `Open ${newPresentation}` })).toBeVisible();
		await test.info().attach("Inside a folder", {
			body: await page.screenshot({ animations: "disabled" }),
			contentType: "image/png",
		});

		await page.getByRole("button", { name: "Table view", exact: true }).click();
		const table = page.getByRole("table", { name: "Presentations", exact: true });
		await table.getByRole("button", { name: `Move ${presentation}`, exact: true }).click();
		await page.getByRole("combobox", { name: "Destination folder" }).click();
		await page.getByRole("option", { name: "Presentations (top level)", exact: true }).click();
		await page.getByRole("button", { name: "Move", exact: true }).click();
		await expect(table.getByRole("link", { name: presentation, exact: true })).toHaveCount(0);

		await folderNavigation.getByRole("link", { name: "All presentations" }).click();
		const tableProjectLink = table.getByRole("link", { name: presentation, exact: true });
		await tableProjectLink.dragTo(folderLink);
		await expect(tableProjectLink).toHaveCount(0);
		await folderLink.click();
		await tableProjectLink.dragTo(
			folderNavigation.getByRole("link", { name: "All presentations" }),
		);
		await expect(tableProjectLink).toHaveCount(0);
		await folderNavigation.getByRole("link", { name: "All presentations" }).click();
		await page.getByRole("button", { name: "Grid view", exact: true }).click();
		await expect(folderLink).toBeVisible();
		await expect(projectLink).toBeVisible();
		await test.info().attach("Presentation overview with folders", {
			body: await page.screenshot({ animations: "disabled" }),
			contentType: "image/png",
		});

		await page.getByRole("button", { name: `Delete folder ${renamedFolder}`, exact: true }).click();
		await page.getByRole("button", { name: "Delete folder", exact: true }).click();
		await expect(folderLink).toHaveCount(0);
		await expect(page.getByRole("link", { name: `Open ${newPresentation}` })).toBeVisible();
	});
});

test.describe("Presentation lifecycle", () => {
	test("create a presentation and open it", async ({ page }) => {
		await page.goto("/");

		await page.getByRole("button", { name: "Create Presentation" }).click();
		await expect(page.getByRole("dialog")).toBeVisible();
		await expect(page.getByRole("heading", { name: "Create Presentation" })).toBeVisible();

		await fillPresentationName(page, PRESENTATION_NAME);
		await page.getByRole("button", { name: "Continue" }).click();

		await expect(page.getByRole("heading", { name: "Choose a Theme" })).toBeVisible();
		await expect(page.getByRole("button", { name: "Default" })).toBeVisible();
		await expect(page.getByRole("button", { name: "Westfälische Hochschule" })).toBeVisible();

		await page.getByRole("button", { name: "Create" }).click();

		await expect(page.getByRole("dialog")).not.toBeVisible();
		await expect(page).toHaveURL(/\/presentations\/.+/);

		await waitForSidebar(page);
		await expect(page).toHaveTitle(`${PRESENTATION_NAME} - Marp Collab`);
	});

	test("switches between the project grid and data table", async ({ page }) => {
		await page.goto("/");
		await createPresentation(page, "Table View Test");
		await page.goto("/");

		await page.getByRole("button", { name: "Table view", exact: true }).click();

		const table = page.getByRole("table", { name: "Presentations" });
		await expect(table).toBeVisible();
		await expect(table.getByRole("link", { name: "Table View Test" })).toBeVisible();

		await page.getByRole("button", { name: "Grid view", exact: true }).click();
		await expect(table).not.toBeVisible();
		await expect(page.getByRole("link", { name: "Open Table View Test" })).toBeVisible();
	});

	test("resumes a deck at its saved position and remembers starred presentations", async ({
		page,
	}) => {
		await openNewPresentation(page, "Library tour");
		const editor = page.locator(".cm-content");
		await editor.click();
		await page.keyboard.press("ControlOrMeta+A");
		await page.keyboard.insertText("# First slide\n\n---\n\n# Second slide");
		await expect(
			page
				.frameLocator('iframe[title="Marp preview"]')
				.getByRole("heading", { name: "Second slide" }),
		).toBeVisible();
		await page.getByRole("link", { name: "Back to presentations" }).click();
		await expect(page.getByText("Slide 2 of 2", { exact: false })).toBeVisible();
		await page.getByRole("button", { name: "Star Library tour" }).click();
		await page.mouse.move(0, 0);
		await test.info().attach("Presentation library", {
			body: await page.screenshot({ animations: "disabled" }),
			contentType: "image/png",
		});
		await page.getByRole("button", { name: "Table view", exact: true }).click();
		await page.reload();
		await page.getByRole("button", { name: "Starred", exact: true }).click();
		await expect(page.getByRole("table").getByRole("link", { name: "Library tour" })).toBeVisible();
		await page.getByRole("button", { name: "All presentations" }).click();
		await page.getByRole("link", { name: "Resume", exact: true }).click();
		await expect(page.locator(".cm-activeLine")).toContainText("Second slide");
	});

	test("create dialog validates required name", async ({ page }) => {
		await page.goto("/");

		await page.getByRole("button", { name: "Create Presentation" }).click();
		await expect(page.getByRole("dialog")).toBeVisible();

		await expect(page.getByRole("button", { name: "Continue" })).toBeDisabled();
	});

	test("cancel create dialog discards input", async ({ page }) => {
		await page.goto("/");

		await page.getByRole("button", { name: "Create Presentation" }).click();
		await fillPresentationName(page, "Draft");
		await page.getByRole("button", { name: "Cancel" }).click();

		await expect(page.getByRole("dialog")).not.toBeVisible();
		await expect(page.getByText("Draft")).not.toBeVisible();
	});

	test("back button returns to the name step and preserves the name", async ({ page }) => {
		await page.goto("/");

		await page.getByRole("button", { name: "Create Presentation" }).click();
		await fillPresentationName(page, "Back Step Test");
		await page.getByRole("button", { name: "Continue" }).click();
		await expect(page.getByRole("heading", { name: "Choose a Theme" })).toBeVisible();

		await page.getByRole("button", { name: "Back" }).click();

		await expect(page.getByRole("heading", { name: "Create Presentation" })).toBeVisible();
		await expect(page.getByRole("textbox", { name: "Name" })).toHaveValue("Back Step Test");
	});

	test("closing the dialog resets the theme step back to the name step", async ({ page }) => {
		await page.goto("/");

		await page.getByRole("button", { name: "Create Presentation" }).click();
		await fillPresentationName(page, "Reset Step Test");
		await page.getByRole("button", { name: "Continue" }).click();
		await expect(page.getByRole("heading", { name: "Choose a Theme" })).toBeVisible();

		await page.getByRole("button", { name: "Close" }).click();
		await expect(page.getByRole("dialog")).not.toBeVisible();

		await page.getByRole("button", { name: "Create Presentation" }).click();
		await expect(page.getByRole("heading", { name: "Create Presentation" })).toBeVisible();
		await expect(page.getByRole("textbox", { name: "Name" })).toHaveValue("");
	});

	test("creates a presentation seeded with the selected theme", async ({ page }) => {
		await page.goto("/");

		await createPresentation(page, "WHS Theme Test", "whs");

		await expect(page).toHaveURL(/\/presentations\/.+/);
		await waitForSidebar(page);

		await expect(page.getByRole("button", { name: "theme", exact: true })).toBeVisible();
		await page.getByRole("button", { name: "theme", exact: true }).click();
		await expect(page.getByRole("button", { name: "theme.css" })).toBeVisible();
		await expect(page.getByRole("button", { name: "whs-logo.svg" })).toBeVisible();

		const slide = page.frameLocator('iframe[title="Marp preview"]').locator("section").first();
		await expect(slide).toHaveCSS("font-family", /Inter Variable/);
		await expect
			.poll(() =>
				slide.evaluate((element) =>
					[...element.ownerDocument.fonts].some(
						(font) => font.family.includes("Inter Variable") && font.status === "loaded",
					),
				),
			)
			.toBe(true);
	});
});

test.describe("Editor page — file management", () => {
	test.beforeEach(async ({ page }) => {
		await openNewPresentation(page, PRESENTATION_NAME);

		await waitForSidebar(page);
	});

	test("editor layout is visible with sidebar and panes", async ({ page }) => {
		await expect(page.getByRole("button", { name: "presentation.md" })).toBeVisible();
		await expect(page.locator(".cm-editor")).toBeVisible();
		await expect(page.locator(".cm-content")).toHaveCSS("font-family", /Geist Mono Variable/);
		await expect(page.locator('iframe[title="Marp preview"]')).toBeVisible();
	});

	test("auto-selects presentation.md and shows it in the editor", async ({ page }) => {
		await expect(page.getByText("Active file: presentation.md")).toBeVisible();
	});

	test("create a markdown file and select it", async ({ page }) => {
		await page.getByRole("button", { name: "New file" }).click();
		await expect(page.getByRole("dialog")).toBeVisible();
		await expect(page.getByRole("heading", { name: "New File" })).toBeVisible();

		await fillNewFileName(page, MARKDOWN_FILE_NAME);
		await page.getByRole("button", { name: "Create" }).click();

		await expect(page.getByRole("dialog")).not.toBeVisible();
		await expect(page.getByText(MARKDOWN_FILE_NAME)).toBeVisible();

		await page.getByText(MARKDOWN_FILE_NAME).click();
		await expect(page.getByText(`Active file: ${MARKDOWN_FILE_NAME}`)).toBeVisible();
	});

	test("create a CSS file", async ({ page }) => {
		await page.getByRole("button", { name: "New file" }).click();
		await fillNewFileName(page, CSS_FILE_NAME);
		await page.getByRole("button", { name: "Create" }).click();

		await expect(page.getByRole("dialog")).not.toBeVisible();
		await expect(page.getByText(CSS_FILE_NAME)).toBeVisible();
	});

	test("create a folder", async ({ page }) => {
		await page.getByRole("button", { name: "New folder" }).click();
		await expect(page.getByRole("dialog")).toBeVisible();
		await expect(page.getByRole("heading", { name: "New Folder" })).toBeVisible();

		await page.getByLabel("Folder name").fill(FOLDER_NAME);
		await page.getByRole("button", { name: "Create" }).click();

		await expect(page.getByRole("dialog")).not.toBeVisible();
		await expect(page.getByText(FOLDER_NAME)).toBeVisible();
	});

	test("create a file inside a folder using slash syntax", async ({ page }) => {
		await page.getByRole("button", { name: "New file" }).click();
		await fillNewFileName(page, `${FOLDER_NAME}/notes.md`);
		await page.getByRole("button", { name: "Create" }).click();

		await expect(page.getByRole("dialog")).not.toBeVisible();
		await page.getByText(FOLDER_NAME).click();
		await expect(page.getByText("notes.md")).toBeVisible();
	});

	test("delete a file", async ({ page }) => {
		await page.getByRole("button", { name: "New file" }).click();
		await fillNewFileName(page, "to-delete.md");
		await page.getByRole("button", { name: "Create" }).click();
		await expect(page.getByRole("dialog")).not.toBeVisible();
		await expect(page.getByText("to-delete.md")).toBeVisible();

		await clickSidebarDelete(page, "to-delete.md", "Delete file");

		await expect(page.getByRole("dialog")).toBeVisible();
		await page.getByRole("button", { name: "Delete" }).click();

		await expect(page.getByRole("dialog")).not.toBeVisible();
		await expect(page.getByText("to-delete.md")).not.toBeVisible();
	});

	test("delete a folder", async ({ page }) => {
		await page.getByRole("button", { name: "New folder" }).click();
		await page.getByLabel("Folder name").fill("temp-folder");
		await page.getByRole("button", { name: "Create" }).click();
		await expect(page.getByRole("dialog")).not.toBeVisible();
		await expect(page.getByText("temp-folder")).toBeVisible();

		await clickSidebarDelete(page, "temp-folder", "Delete folder");

		await expect(page.getByRole("dialog")).toBeVisible();
		await page.getByRole("button", { name: "Delete" }).click();

		await expect(page.getByRole("dialog")).not.toBeVisible();
		await expect(page.getByText("temp-folder")).not.toBeVisible();
	});

	test("cancel file deletion keeps the file", async ({ page }) => {
		await page.getByRole("button", { name: "New file" }).click();
		await fillNewFileName(page, "keep-me.md");
		await page.getByRole("button", { name: "Create" }).click();
		await expect(page.getByRole("dialog")).not.toBeVisible();

		await clickSidebarDelete(page, "keep-me.md", "Delete file");

		await expect(page.getByRole("dialog")).toBeVisible();
		await page.getByRole("button", { name: "Cancel" }).click();

		await expect(page.getByRole("dialog")).not.toBeVisible();
		await expect(page.getByText("keep-me.md")).toBeVisible();
	});
	test("rename a selected markdown file", async ({ page }) => {
		await page.getByRole("button", { name: "New file" }).click();
		await fillNewFileName(page, "rename-me.md");
		await page.getByRole("button", { name: "Create" }).click();
		await expect(page.getByRole("dialog")).not.toBeVisible();

		await page.getByRole("button", { name: "rename-me.md" }).click();
		await expect(page.getByText("Active file: rename-me.md")).toBeVisible();

		await clickSidebarRename(page, "rename-me.md", "Rename file");
		await expect(page.getByRole("heading", { name: "Rename File" })).toBeVisible();
		await page.getByRole("textbox", { name: "Name" }).fill("renamed.md");
		await page.getByRole("button", { name: "Rename" }).click();

		await expect(page.getByRole("dialog")).not.toBeVisible();
		await expect(page.getByRole("button", { name: "renamed.md" })).toBeVisible();
		await expect(page.getByText("rename-me.md")).not.toBeVisible();
		await expect(page.getByText("Active file: renamed.md")).toBeVisible();
	});

	test("rename a folder and keep nested files visible", async ({ page }) => {
		await page.getByRole("button", { name: "New file" }).click();
		await fillNewFileName(page, "old-folder/nested.md");
		await page.getByRole("button", { name: "Create" }).click();
		await expect(page.getByRole("dialog")).not.toBeVisible();

		await page.getByRole("button", { name: "old-folder" }).click();
		await expect(page.getByRole("button", { name: "nested.md" })).toBeVisible();

		await clickSidebarRename(page, "old-folder", "Rename folder");
		await expect(page.getByRole("heading", { name: "Rename Folder" })).toBeVisible();
		await page.getByRole("textbox", { name: "Name" }).fill("new-folder");
		await page.getByRole("button", { name: "Rename" }).click();

		await expect(page.getByRole("dialog")).not.toBeVisible();
		await expect(page.getByRole("button", { name: "new-folder" })).toBeVisible();
		await expect(page.getByRole("button", { name: "nested.md" })).toBeVisible();
		await expect(page.getByText("old-folder")).not.toBeVisible();
	});

	test("previews an uploaded image from the sidebar", async ({ page }) => {
		await page.getByRole("button", { name: "Upload file" }).click();
		await page.locator('input[type="file"]').setInputFiles({
			name: "preview.png",
			mimeType: "image/png",
			buffer: Buffer.from(
				"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=",
				"base64",
			),
		});
		await page.getByRole("button", { name: "Upload", exact: true }).click();
		await expect(page.getByRole("dialog")).not.toBeVisible();
		await expect(page.getByRole("button", { name: "preview.png" })).toBeVisible({
			timeout: 5_000,
		});

		await page.getByRole("button", { name: "preview.png" }).click();

		await expect(page.getByRole("heading", { name: "preview.png" })).toBeVisible();
		const image = page.getByRole("img", { name: "preview.png" });
		await expect(image).toBeVisible();
		await expect(image).toHaveAttribute("src", /\/projects\/.+\/files\/preview\.png$/);
		await expect(page.getByText("Active file: presentation.md")).toBeVisible();
	});
});

test.describe("Editor: content editing", () => {
	test("shows slide dividers and jumps between slides with quick find", async ({ page }) => {
		await openNewPresentation(page, "Alpine field notes");
		const editor = page.locator(".cm-content");
		const preview = page.frameLocator('iframe[title="Marp preview"]');
		await editor.click();
		await page.keyboard.press("ControlOrMeta+A");
		await page.keyboard.insertText(
			"---\nmarp: true\n---\n# The route\n\nSix days on foot\n\n---\n\n# High meadow\n\n2,400 m · July\n\n<!-- Introduce the research team. -->",
		);
		await expect(editor.locator(".cm-slide-divider")).toHaveCount(1);
		await expect(preview.locator("[data-current-slide]")).toContainText("High meadow");
		await editor.focus();
		await page.keyboard.press("ControlOrMeta+k");
		const quickFind = page.getByRole("combobox", { name: "Find a slide or file" });
		await expect(quickFind).toBeFocused();
		await quickFind.fill("route");
		await page.keyboard.press("Enter");
		await expect(page.locator(".cm-activeLine")).toContainText("The route");
		await expect(preview.locator("[data-current-slide]")).toContainText("The route");
		await page.getByRole("button", { name: "Quick find", exact: true }).click();
		await expect(quickFind).toBeFocused();
		await quickFind.fill("meadow");
		await page.keyboard.press("Enter");
		await expect(preview.locator("[data-current-slide]")).toContainText("High meadow");
		await page.getByRole("button", { name: /^Slides \(/ }).click();
		await expect(
			page
				.frameLocator('iframe[title="Slide overview"]')
				.getByRole("button", { name: "Jump to slide 2", exact: true }),
		).toHaveAttribute("aria-current", "true");
	});

	test("expands includes, refreshes their content and navigates all included slides", async ({
		page,
	}) => {
		const projectId = await openNewPresentation(page, "Markdown Include Test");
		await waitForSidebar(page);
		const upload = async (text: string) => {
			const response = await page.request.post(`/api/v1/projects/${projectId}/files/upload`, {
				multipart: {
					file: { name: "part.md", mimeType: "text/markdown", buffer: Buffer.from(text) },
				},
			});
			expect(response.ok()).toBeTruthy();
		};
		await upload("# Included first\n\n---\n\n# Included second");
		const editor = page.locator(".cm-content");
		await editor.click();
		await page.keyboard.press("ControlOrMeta+A");
		await page.keyboard.insertText("# Main\n\n---\n\n<!-- @include: part.md -->");
		const preview = page.frameLocator('iframe[title="Marp preview"]');
		await expect(preview.getByRole("heading", { name: "Included second" })).toBeAttached({
			timeout: 15_000,
		});
		await upload("# Updated first\n\n---\n\n# Updated second");
		await expect(preview.getByRole("heading", { name: "Updated second" })).toBeAttached({
			timeout: 15_000,
		});
		await expect(editor).toContainText("<!-- @include: part.md -->");
		await expect(editor).not.toContainText("Updated second");
		await page.getByRole("button", { name: /^Slides \(/ }).click();
		const overview = page.frameLocator('iframe[title="Slide overview"]');
		await expect(overview.getByRole("heading", { name: "Updated second" })).toBeVisible();
		await expect(
			page.getByText("Edit the source files to change slides in this deck with includes."),
		).toBeVisible();
		await expect(page.getByRole("button", { name: "Add slide" })).toHaveCount(0);
		await overview.getByRole("button", { name: "Jump to slide 3", exact: true }).click();
		await expect(editor.locator(".cm-activeLine")).toContainText("<!-- @include: part.md -->");
		await expect(
			overview.getByRole("button", { name: "Jump to slide 3", exact: true }),
		).toHaveAttribute("aria-current", "true");
		await overview.getByRole("button", { name: "Jump to slide 2", exact: true }).click();
		await expect(
			overview.getByRole("button", { name: "Jump to slide 2", exact: true }),
		).toHaveAttribute("aria-current", "true");
		await expect(preview.locator("[data-current-slide]")).toContainText("Updated first");
		await page.getByRole("button", { name: "Present", exact: true }).click();
		await expect(page.getByText("Slide 1/3", { exact: true })).toBeVisible();
		await page.getByRole("button", { name: "Next", exact: true }).click();
		await page.getByRole("button", { name: "Next", exact: true }).click();
		await expect(page.getByText("Slide 3/3", { exact: true })).toBeVisible();
		await expect(page.getByRole("button", { name: "Next", exact: true })).toBeDisabled();
		const includeUrl = `**/api/v1/projects/${projectId}/files/part.md`;
		let failed = false;
		await page.route(includeUrl, async (route) => {
			await route.fulfill({ status: 503, body: "Temporary failure" });
			failed = true;
		});
		await expect.poll(() => failed, { timeout: 10_000 }).toBeTruthy();
		// Let the failed response reach the resolver before inspecting the frame.
		await page.evaluate(
			() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
		);
		await expect(page.getByText("Slide 3/3", { exact: true })).toBeVisible();
		const presentation = page.frameLocator('iframe[title="Presentation"]');
		await expect(presentation.getByRole("heading", { name: "Updated second" })).toBeAttached();
		await page.unroute(includeUrl);
		await upload("# Recovered first\n\n---\n\n# Recovered second");
		await expect(presentation.getByRole("heading", { name: "Recovered second" })).toBeAttached({
			timeout: 15_000,
		});
		await expect(page.getByText("Slide 3/3", { exact: true })).toBeVisible();
	});

	test("adds, duplicates, reorders and bulk deletes slides from thumbnails", async ({
		page,
		context,
	}) => {
		await openNewPresentation(page, "Thumbnail slide actions");
		await waitForSidebar(page);

		const editor = page.locator(".cm-content");
		await editor.fill(
			"---\nmarp: true\npaginate: true\n---\n\n# Opening\n\n---\n\n<!-- _class: lead -->\n\n# Research\n\n---\n\n# Results\n\n---\n\n# Next steps",
		);
		await page.getByRole("button", { name: /^Slides \(/ }).click();

		const overview = page.frameLocator('iframe[title="Slide overview"]');
		const titles = overview.getByRole("heading", { level: 1 });
		const openSlideActions = () =>
			overview.locator('.thumb-label[aria-current="true"]').press("Shift+F10");
		await expect(titles).toHaveText(["Opening", "Research", "Results", "Next steps"]);
		await overview.getByRole("button", { name: "Jump to slide 2" }).press("Enter");
		await expect(overview.getByRole("button", { name: "Jump to slide 2" })).toHaveAttribute(
			"aria-current",
			"true",
		);

		const peer = await context.newPage();
		await peer.goto(page.url());
		await expect(peer.locator(".cm-content")).toContainText("# Research");
		await page.bringToFront();
		await page.getByRole("button", { name: "Add slide" }).click();
		await expect(titles).toHaveText(["Opening", "Research", "New slide", "Results", "Next steps"]);
		await expect(peer.locator(".cm-content")).toContainText("# New slide");

		await overview.getByRole("button", { name: "Jump to slide 2" }).click();
		await expect(overview.getByRole("button", { name: "Jump to slide 2" })).toHaveAttribute(
			"aria-current",
			"true",
		);
		await openSlideActions();
		await page.getByRole("menuitem", { name: "Duplicate slide" }).click();
		await expect(titles).toHaveText([
			"Opening",
			"Research",
			"Research",
			"New slide",
			"Results",
			"Next steps",
		]);
		await expect(overview.locator("section.lead")).toHaveCount(2);
		await openSlideActions();
		await page.getByRole("menuitem", { name: "Delete slide", exact: true }).click();
		await expect(titles).toHaveText(["Opening", "Research", "New slide", "Results", "Next steps"]);

		await expect(page.getByRole("menu")).toHaveCount(0);
		const jump1 = overview.getByRole("button", { name: "Jump to slide 1" });
		await jump1.scrollIntoViewIfNeeded();
		const first = (await jump1.boundingBox())!;
		const second = (await overview.locator(".thumb-grid > svg").nth(1).boundingBox())!;
		await page.mouse.move(first.x + first.width / 2, first.y + first.height / 2);
		await page.mouse.down();
		await page.mouse.move(second.x + second.width / 2, second.y + second.height * 0.8, {
			steps: 12,
		});
		await page.mouse.up();
		await expect(titles).toHaveText(["Research", "Opening", "New slide", "Results", "Next steps"]);
		await editor.press("ControlOrMeta+z");
		await expect(titles).toHaveText(["Opening", "Research", "New slide", "Results", "Next steps"]);

		await page.getByRole("button", { name: "Select slides" }).click();
		await overview.getByRole("button", { name: "Select slide 1", exact: true }).press("Space");
		await overview.getByRole("button", { name: "Select slide 3", exact: true }).click();
		await expect(page.getByRole("status").filter({ hasText: "2 selected" })).toBeVisible();
		await page.getByRole("button", { name: "Move selected down" }).click();
		await expect(titles).toHaveText(["Research", "Results", "Opening", "New slide", "Next steps"]);
		await expect(
			overview.getByRole("button", { name: "Select slide 3", exact: true }),
		).toHaveAttribute("aria-pressed", "true");
		await page.getByRole("button", { name: "Delete selected" }).click();
		await expect(titles).toHaveText(["Research", "Results", "Next steps"]);
		await expect(peer.locator(".cm-content")).not.toContainText("# New slide");
		await expect(editor).toContainText("paginate: true");
		await expect(overview.locator("section.lead")).toHaveCount(1);
		await editor.press("ControlOrMeta+z");
		await expect(titles).toHaveText(["Research", "Results", "Opening", "New slide", "Next steps"]);
		await peer.close();
	});

	test("opens the shadcn context menu on the clicked slide or selected slides", async ({
		page,
	}) => {
		await openNewPresentation(page, "Thumbnail context menu");
		await waitForSidebar(page);

		await page.locator(".cm-content").fill("# Opening\n\n---\n\n# Research\n\n---\n\n# Findings");
		await page.getByRole("button", { name: /^Slides \(/ }).click();
		const frame = page.locator('iframe[title="Slide overview"]');
		const overview = frame.contentFrame();
		const titles = overview.getByRole("heading", { level: 1 });
		const slideMenu = page.getByRole("menu", { name: "Slide actions" });
		const jumpTo = (index: number) =>
			overview.getByRole("button", { name: `Jump to slide ${index}`, exact: true });
		await expect(titles).toHaveText(["Opening", "Research", "Findings"]);
		await jumpTo(1).click();

		await overview.locator(".thumb-slide").nth(1).click({ button: "right" });
		await expect(slideMenu.getByText("Slide 2", { exact: true })).toBeVisible();
		await expect(jumpTo(1)).toHaveAttribute("aria-current", "true");
		await slideMenu.getByRole("menuitem", { name: "Duplicate slide" }).click();
		await expect(titles).toHaveText(["Opening", "Research", "Research", "Findings"]);

		await jumpTo(2).press("Shift+F10");
		const addAfter = slideMenu.getByRole("menuitem", { name: "Add slide after" });
		// The menu takes focus a moment after it appears.
		await expect(slideMenu).toBeFocused();
		await page.keyboard.press("ArrowDown");
		await expect(addAfter).toBeFocused();
		await page.keyboard.press("Escape");
		await expect(slideMenu).toBeHidden();
		await expect(frame).toBeFocused();
		await expect(jumpTo(2)).toBeFocused();
		await jumpTo(2).press("Shift+F10");
		await expect(slideMenu).toBeFocused();
		await page.keyboard.press("Escape");
		await expect(slideMenu).toBeHidden();

		await page.getByRole("button", { name: "Select slides" }).click();
		for (const index of [2, 3]) {
			await overview.getByRole("button", { name: `Select slide ${index}`, exact: true }).click();
		}
		await expect(page.getByRole("status").filter({ hasText: "2 selected" })).toBeVisible();
		await overview.locator(".thumb-slide").nth(0).click({ button: "right" });
		await expect(slideMenu.getByText("Slide 1", { exact: true })).toBeVisible();
		await page.keyboard.press("Escape");
		await overview.locator(".thumb-slide").nth(1).click({ button: "right" });
		await page
			.getByRole("menu", { name: "Selection actions" })
			.getByRole("menuitem", { name: "Delete selected slides" })
			.click();
		await expect(titles).toHaveText(["Opening", "Findings"]);
	});

	test("names and moves slide sections from thumbnails", async ({ page }, testInfo) => {
		await openNewPresentation(page, "Field research briefing");
		await waitForSidebar(page);

		const editor = page.locator(".cm-content");
		await editor.fill(
			"---\nmarp: true\n---\n\n# Project brief\n\nScope and objectives\n\n---\n\n# Research plan\n\nMethods and fieldwork\n\n---\n\n# Observations\n\nPatterns from the field\n\n---\n\n# Next steps\n\nWhat we’ll test next",
		);
		await page.getByRole("button", { name: /^Slides \(/ }).click();
		const overview = page.frameLocator('iframe[title="Slide overview"]');
		const titles = overview.getByRole("heading", { level: 1 });
		const openSlideActions = () =>
			overview.locator('.thumb-label[aria-current="true"]').press("Shift+F10");

		for (const [slide, name] of [
			[1, "Introduction"],
			[3, "Findings"],
		] as const) {
			const thumbnail = overview.getByRole("button", {
				name: `Jump to slide ${slide}`,
				exact: true,
			});
			await thumbnail.click();
			await expect(thumbnail).toHaveAttribute("aria-current", "true");
			await openSlideActions();
			await page.getByRole("menuitem", { name: "Start section here" }).click();
			await page.getByLabel("Section name").fill(name);
			await page.getByRole("button", { name: "Create section" }).click();
			await expect(overview.getByRole("button", { name: `Jump to section ${name}` })).toBeVisible();
		}
		await openSlideActions();
		await page.getByRole("menuitem", { name: "Rename section" }).click();
		await page.getByLabel("Section name").fill("Field findings");
		await page.getByRole("button", { name: "Save name" }).click();
		await expect(
			overview.getByRole("button", { name: "Jump to section Field findings" }),
		).toBeVisible();

		await overview.locator(".thumb-slide").nth(2).click({ button: "right" });
		await expect(page.getByRole("menuitem", { name: "Move section up" })).toBeVisible();
		await testInfo.attach("Slide thumbnail context menu and sections", {
			body: await page.screenshot({ animations: "disabled" }),
			contentType: "image/png",
		});
		await page.getByRole("menuitem", { name: "Move section up" }).click();
		await expect(titles).toHaveText([
			"Observations",
			"Next steps",
			"Project brief",
			"Research plan",
		]);
		await expect(overview.getByRole("button", { name: /Jump to section/ })).toHaveText([
			"Field findings",
			"Introduction",
		]);

		await page.getByRole("button", { name: "Select slides" }).click();
		await overview.getByRole("button", { name: "Select section Field findings" }).click();
		await expect(page.getByRole("status").filter({ hasText: "2 selected" })).toBeVisible();
		await expect(
			overview.getByRole("button", { name: "Select slide 2", exact: true }),
		).toHaveAttribute("aria-pressed", "true");
		await testInfo.attach("Slide thumbnail multi-selection", {
			body: await page.screenshot({ animations: "disabled" }),
			contentType: "image/png",
		});
		await page.reload();
		await page.getByRole("button", { name: /^Slides \(/ }).click();
		await expect(
			overview.getByRole("button", { name: "Jump to section Field findings" }),
		).toBeVisible();
		await expect(titles).toHaveText([
			"Observations",
			"Next steps",
			"Project brief",
			"Research plan",
		]);
	});

	test("guards thumbnail actions when a collaborator changes the deck or a slide holds deck settings", async ({
		page,
		context,
	}) => {
		await openNewPresentation(page, "Thumbnail edit safeguards");
		await waitForSidebar(page);

		const source = "# Opening\n\n---\n\n# Deck defaults\n\n<!-- theme: gaia -->\n\n---";
		const editor = page.locator(".cm-content");
		await editor.fill(source);
		await page.getByRole("button", { name: /^Slides \(/ }).click();
		const overview = page.frameLocator('iframe[title="Slide overview"]');
		const last = overview.getByRole("button", { name: "Jump to slide 3", exact: true });
		await last.click();
		await expect(last).toHaveAttribute("aria-current", "true");

		const settingsSlide = overview.getByRole("button", { name: "Jump to slide 2", exact: true });
		await settingsSlide.click();
		await expect(settingsSlide).toHaveAttribute("aria-current", "true");

		const peer = await context.newPage();
		await peer.goto(page.url());
		const peerEditor = peer.locator(".cm-content");
		await expect(peerEditor).toContainText("# Deck defaults");
		await page.bringToFront();

		const deleteSlide = page.getByRole("menuitem", { name: "Delete slide", exact: true });
		await settingsSlide.press("Shift+F10");
		await expect(deleteSlide).toBeVisible();
		// Typing in another slide keeps the menu open; a slide moving into its
		// place closes it.
		await peerEditor.fill(source + "\n\n# Closing");
		await expect(overview.getByRole("heading", { name: "Closing" })).toBeVisible();
		await expect(deleteSlide).toBeVisible();
		await peerEditor.fill("# Opening\n\n---\n\n# Inserted\n\n---\n\n" + source.slice(16));
		await expect(overview.getByRole("heading", { name: "Inserted" })).toBeVisible();
		await expect(deleteSlide).toBeHidden();
		await peerEditor.fill(source + "\n\n# Closing");
		await expect(overview.getByRole("heading", { name: "Inserted" })).toHaveCount(0);

		await settingsSlide.press("Shift+F10");
		await deleteSlide.click();
		await expect(
			page.getByText(
				"Move deck-wide directives to the front matter before making this slide edit.",
			),
		).toBeVisible();
		await expect(editor).toContainText("<!-- theme: gaia -->");
		await expect(overview.getByRole("heading", { name: "Deck defaults" })).toBeVisible();

		await page.getByRole("button", { name: "Select slides" }).click();
		await overview.getByRole("button", { name: "Select slide 2", exact: true }).click();
		await expect(page.getByRole("status").filter({ hasText: "1 selected" })).toBeVisible();
		await peerEditor.fill(source + "\n\n# Closing remarks\n\n---\n\n# Appendix");
		await expect(overview.getByRole("heading", { name: "Appendix" })).toBeVisible();
		await expect(page.getByRole("status").filter({ hasText: "1 selected" })).toBeVisible();
		await peerEditor.fill("# Opening\n\n---\n\n# Closing remarks\n\n---\n\n" + source.slice(16));
		await expect(overview.getByRole("heading", { level: 1 })).toHaveText([
			"Opening",
			"Closing remarks",
			"Deck defaults",
		]);
		await expect(page.getByRole("button", { name: "Select slides" })).toBeVisible();
		await page.getByRole("button", { name: "Select slides" }).click();
		await expect(
			overview.getByRole("button", { name: "Select slide 2", exact: true }),
		).toHaveAttribute("aria-pressed", "false");
		await page.getByRole("button", { name: "Done selecting" }).click();

		// Deleting the slide that turns on pagination would restyle the slides after it.
		await peerEditor.fill("# One\n\n---\n\n<!-- paginate: true -->\n\n# Two\n\n---\n\n# Three");
		await expect(overview.getByRole("heading", { name: "Three" })).toBeVisible();
		await settingsSlide.press("Shift+F10");
		await deleteSlide.click();
		await expect(
			page.getByText(/restyle other slides through directives they inherit/),
		).toBeVisible();
		await expect(editor).toContainText("<!-- paginate: true -->");
		await peer.close();
	});

	test("type into the CodeMirror editor and see live preview update", async ({ page }) => {
		await openNewPresentation(page, "Editor Flow Test");

		const editor = page.locator(".cm-content");
		await expect(editor).toBeVisible({ timeout: 10_000 });

		await editor.click();
		await page.keyboard.press("ControlOrMeta+A");
		await page.keyboard.type("# Hello World");

		const previewFrame = page.frameLocator('iframe[title="Marp preview"]');
		await expect(previewFrame.getByRole("heading", { name: "Hello World" })).toBeVisible({
			timeout: 10_000,
		});
	});

	test("editing resumes after a failed Git sync", async ({ page }) => {
		const projectId = await openNewPresentation(page, "Git reconnect regression");
		await expect(page.getByLabel("Connected", { exact: true })).toBeVisible();
		const response = await page.request.post(`/api/v1/projects/${projectId}/git/push`);
		expect(response.status()).toBe(409);
		await expect(page.getByLabel("Connected", { exact: true })).toBeVisible();
		const editor = page.locator(".cm-content");
		await expect(editor).toHaveAttribute("contenteditable", "true");
		await editor.click();
		await page.keyboard.press("ControlOrMeta+A");
		await page.keyboard.type("# Saved after failed sync");
		// A second sync flushes the server document, proving the recreated connection accepts edits.
		await expect(
			page
				.frameLocator('iframe[title="Marp preview"]')
				.getByRole("heading", { name: "Saved after failed sync" }),
		).toBeVisible();
		await page.request.post(`/api/v1/projects/${projectId}/git/push`);
		await page.reload();
		await expect(page.locator(".cm-content")).toContainText("Saved after failed sync");
	});

	test("drop and paste images into the editor using an image folder", async ({ page }) => {
		await openNewPresentation(page, "Editor Image Drop Test");
		await waitForSidebar(page);
		await page.getByRole("button", { name: "New folder" }).click();
		await page.getByLabel("Folder name").fill("assets");
		await page.getByRole("button", { name: "Create" }).click();
		await expect(page.getByRole("dialog")).not.toBeVisible();

		const editor = page.locator(".cm-content");
		await expect(editor).toBeVisible({ timeout: 10_000 });
		await editor.click();
		await page.keyboard.press("ControlOrMeta+A");
		await page.keyboard.insertText("# Before\nDrop target\nPaste target\nAfter");

		await dropFileOnEditorLine(page, "Drop target", {
			name: "Dropped Image.PNG",
			mimeType: "image/png",
			content: "image data",
		});

		await page.getByRole("button", { name: "assets", exact: true }).click();
		await expect(page.getByRole("button", { name: "dropped-image.png" })).toBeVisible({
			timeout: 5_000,
		});

		await page.locator(".cm-line").filter({ hasText: "Paste target" }).click();
		await pasteFileInEditor(page, {
			name: "Pasted Image.PNG",
			mimeType: "image/png",
			content: "pasted image data",
		});

		await expect(page.getByRole("button", { name: "pasted-image.png" })).toBeVisible({
			timeout: 5_000,
		});
		const lines = page.locator(".cm-line");
		await expect(lines).toHaveCount(6);
		await expect(lines.nth(0)).toHaveText("# Before");
		await expect(lines.nth(1)).toHaveText("![dropped-image](assets/dropped-image.png)");
		await expect(lines.nth(2)).toHaveText("Drop target");
		await expect(lines.nth(3)).toHaveText("![pasted-image](assets/pasted-image.png)");
		await expect(lines.nth(4)).toHaveText("Paste target");
		await expect(lines.nth(5)).toHaveText("After");
	});

	test("supports formatting shortcuts, swatches, focus dimming, snippets, and include navigation", async ({
		page,
	}) => {
		await openNewPresentation(page, "CodeMirror Enhancements Test");
		await waitForSidebar(page);

		// Create an included deck file so Ctrl/Cmd+Click navigation can open it.
		await page.getByRole("button", { name: "New file" }).click();
		await page.getByRole("textbox", { name: "File name" }).fill("part.md");
		await page.getByRole("button", { name: "Create" }).click();
		await expect(page.getByRole("dialog")).not.toBeVisible();
		await page.getByRole("button", { name: "presentation.md", exact: true }).click();

		const editor = page.locator(".cm-content");
		await expect(editor).toBeVisible({ timeout: 10_000 });
		await editor.click();
		await page.keyboard.press("ControlOrMeta+A");
		await page.keyboard.insertText(
			[
				"---",
				"marp: true",
				"backgroundColor: #0ea5e9",
				"pagniate: true",
				"---",
				"# First slide",
				"<!-- presenter: Test User -->",
				"<!-- Private speaker note -->",
				"<!-- @include: part.md -->",
				"",
				"---",
				"",
				"# Second slide",
				"word",
			].join("\n"),
		);

		await expect(page.locator(".cm-color-swatch")).toHaveCount(1);

		// Marp directive typo triggers a lint warning.
		await expect(page.locator(".cm-lintRange-warning")).toHaveCount(1, { timeout: 5_000 });

		// Bold shortcut wraps selected word and Mod+Enter inserts a new slide.
		await page
			.locator(".cm-line")
			.filter({ hasText: /^word$/ })
			.dblclick();
		await page.keyboard.press("ControlOrMeta+b");
		await expect(page.locator(".cm-line").filter({ hasText: "**word**" })).toBeVisible();
		await page.keyboard.press("End");
		await page.keyboard.press("ControlOrMeta+Enter");
		await page.keyboard.type("Third slide");
		await expect(page.locator(".cm-line").filter({ hasText: "# Third slide" })).toBeVisible();

		// Slash snippets offer and insert templates at start of a line.
		await page.keyboard.press("Enter");
		await page.keyboard.type("/two-col");
		const snippetOption = page
			.locator('.cm-tooltip-autocomplete [role="option"]')
			.filter({ hasText: "/two-col" });
		await expect(snippetOption).toBeVisible();
		await snippetOption.click();
		await expect(editor).toContainText("grid grid-cols-2 gap-8");

		// Focus mode dims inactive slides and Escape restores them.
		await page.getByRole("button", { name: "Enter focus mode" }).click();
		await expect(page.locator(".cm-slide-dimmed").first()).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(page.locator(".cm-slide-dimmed")).toHaveCount(0);

		// Ctrl/Cmd+Click on @include opens the included file.
		const includeLine = page.locator(".cm-line").filter({ hasText: "@include: part.md" });
		await includeLine.click({ position: { x: 140, y: 10 }, modifiers: ["ControlOrMeta"] });
		await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText("part.md");
	});

	test("fits the live preview slide inside a phone-width preview pane", async ({ page }) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await openNewPresentation(page, "Mobile Preview Fit Test");

		const previewFrame = page.frameLocator('iframe[title="Marp preview"]');
		await expect(previewFrame.locator("svg[data-marpit-svg], section").first()).toBeVisible({
			timeout: 10_000,
		});

		await expect
			.poll(async () => {
				const metrics = await getPreviewSlideMetrics(page);
				return metrics.slideWidth > 0 && metrics.slideWidth <= metrics.iframeWidth;
			})
			.toBe(true);
	});

	test("keeps markdown image paths rooted to the markdown file while editing CSS in a folder", async ({
		page,
	}) => {
		await openNewPresentation(page, "CSS Folder Preview Test");
		await waitForSidebar(page);

		await page.getByRole("button", { name: "Upload file" }).click();
		await page.locator('input[type="file"]').setInputFiles({
			name: "photo.png",
			mimeType: "image/png",
			buffer: Buffer.from(
				"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=",
				"base64",
			),
		});
		await page.getByRole("button", { name: "Upload", exact: true }).click();
		await expect(page.getByRole("dialog")).not.toBeVisible();
		await expect(page.getByRole("button", { name: "photo.png" })).toBeVisible({ timeout: 5_000 });

		const editor = page.locator(".cm-content");
		await expect(editor).toBeVisible({ timeout: 10_000 });
		await editor.click();
		await page.keyboard.press("ControlOrMeta+A");
		await page.keyboard.type("![photo](photo.png)");

		await expect.poll(() => getPreviewImageReference(page)).toContain("/projects/");
		await expect.poll(() => getPreviewImageReference(page)).toContain("/files/photo.png");

		await page.getByRole("button", { name: "New file" }).click();
		await fillNewFileName(page, "themes/theme.css");
		await page.getByRole("button", { name: "Create" }).click();
		await expect(page.getByRole("dialog")).not.toBeVisible();
		await page.getByRole("button", { name: "themes" }).click();
		await page.getByRole("button", { name: "theme.css" }).click();

		await expect(page.getByText("Active file: presentation.md")).toBeVisible();
		await expect.poll(() => getPreviewImageReference(page)).toContain("/files/photo.png");
		await expect
			.poll(() => getPreviewImageReference(page))
			.not.toContain("/files/themes/photo.png");
	});

	test("applies CSS theme edits to the preview without reloading the page", async ({ page }) => {
		await openNewPresentation(page, "Live CSS Theme Test");
		await waitForSidebar(page);

		await page.getByRole("button", { name: "Upload file" }).click();
		await page.locator('input[type="file"]').setInputFiles({
			name: "live-theme.css",
			mimeType: "text/css",
			buffer: Buffer.from(
				"/* @theme live-theme */\nsection { background: rgb(1, 2, 3); color: white; }",
			),
		});
		await page.getByRole("button", { name: "Upload", exact: true }).click();
		await expect(page.getByRole("dialog")).not.toBeVisible();
		await expect(page.getByRole("button", { name: "live-theme.css" })).toBeVisible({
			timeout: 5_000,
		});

		const editor = page.locator(".cm-content");
		await expect(editor).toBeVisible({ timeout: 10_000 });
		await editor.click();
		await page.keyboard.press("ControlOrMeta+A");
		await page.keyboard.type("---\nmarp: true\ntheme: live-theme\n---\n\n# Live Theme");

		const previewFrame = page.frameLocator('iframe[title="Marp preview"]');
		await expect(previewFrame.getByRole("heading", { name: "Live Theme" })).toBeVisible({
			timeout: 10_000,
		});
		await expect.poll(() => getPreviewSectionBackground(page)).toBe("rgb(1, 2, 3)");

		await page.getByRole("button", { name: "live-theme.css" }).click();
		await expect(editor).toContainText("background: rgb(1, 2, 3)");
		await editor.click();
		await page.keyboard.press("ControlOrMeta+A");
		await page.keyboard.type(
			"/* @theme live-theme */\nsection { background: rgb(10, 20, 30); color: white; }",
		);

		await expect.poll(() => getPreviewSectionBackground(page)).toBe("rgb(10, 20, 30)");
	});

	test("embeds project theme fonts behind a cookie-protected proxy", async ({ page }) => {
		const projectId = await openNewPresentation(page, "Protected Theme Font Test");
		await waitForSidebar(page);

		const font = readFileSync(
			new URL("../../backend/assets/templates/whs/inter.woff2", import.meta.url),
		);
		await page.route(/\/files\/theme-font\.woff2(?:\?|$)/, async (route) => {
			const headers = await route.request().allHeaders();
			if (!headers.cookie || headers.origin === "null") {
				await route.fulfill({ status: 302, headers: { location: "/proxy-login" } });
				return;
			}
			await route.fulfill({ contentType: "font/woff2", body: font });
		});

		const upload = await page.request.post(`/api/v1/projects/${projectId}/files/upload`, {
			multipart: {
				file: {
					name: "protected-font.css",
					mimeType: "text/css",
					buffer: Buffer.from(
						'/* @theme protected-font */ @font-face { font-family: TestFont; src: url("theme-font.woff2"); } section { font-family: TestFont, sans-serif; }',
					),
				},
			},
		});
		expect(upload.ok()).toBeTruthy();

		const editor = page.locator(".cm-content");
		await editor.click();
		await page.keyboard.press("ControlOrMeta+A");
		await page.keyboard.insertText("---\nmarp: true\ntheme: protected-font\n---\n# Protected Font");

		const preview = page.frameLocator('iframe[title="Marp preview"]');
		await expect
			.poll(() =>
				preview.getByRole("heading", { name: "Protected Font" }).evaluate(async (heading) => {
					const fonts = await heading.ownerDocument.fonts.load("16px TestFont");
					return fonts.some((font) => font.status === "loaded");
				}),
			)
			.toBe(true);
	});

	test("renders diagrams, highlighted code and math in the preview", async ({ page }) => {
		await openNewPresentation(page, "Diagram Test");

		const editor = page.locator(".cm-content");
		await expect(editor).toBeVisible({ timeout: 10_000 });
		await editor.click();
		await page.keyboard.press("ControlOrMeta+A");
		await page.keyboard.insertText(
			[
				"---\nmarp: true\ntailwind: true\n---",
				'<p class="bg-sky-500">Tailwind box</p>',
				"```mermaid\ngraph LR\n  Draft --> Publish\n```",
				"```js {1}\nconst answer = 42;\n```",
				String.raw`$\mathcal{L}$`,
			].join("\n\n"),
		);

		const preview = page.frameLocator('iframe[title="Marp preview"]');
		await expect(preview.locator("svg.pele").getByText("Publish")).toBeVisible({ timeout: 10_000 });
		// Tailwind, Shiki and the script letters of MathJax load on demand, in any order.
		await expect(preview.locator("pre .line.highlighted")).toContainText("const answer");
		await expect(preview.locator("mjx-container path").first()).toBeVisible();
		await expect(preview.getByText("Tailwind box")).toHaveCSS(
			"background-color",
			"oklch(0.685 0.169 237.323)",
		);
	});

	test("styles slides with Tailwind classes and completes them in the editor", async ({ page }) => {
		await openNewPresentation(page, "Tailwind Test");

		const editor = page.locator(".cm-content");
		await expect(editor).toBeVisible({ timeout: 10_000 });
		await editor.click();
		await page.keyboard.press("ControlOrMeta+A");
		// insertText skips CodeMirror's bracket and tag auto-closing.
		await page.keyboard.insertText(
			'---\nmarp: true\ntailwind: true\n---\n\n<div class="bg-sky-500 p-4">Tailwind box</div>\n\n',
		);

		const box = page.frameLocator('iframe[title="Marp preview"]').getByText("Tailwind box");
		await expect(box).toHaveCSS("background-color", "oklch(0.685 0.169 237.323)", {
			timeout: 10_000,
		});
		await expect(box).toHaveCSS("padding-top", "16px");

		await page.keyboard.type('<p class="md:bg-rose-500');
		const completions = page.locator(".cm-tooltip-autocomplete");
		await expect(completions.getByRole("option", { name: "bg-rose-500" })).toBeVisible({
			timeout: 10_000,
		});
		await expect(page.locator(".cm-completionInfo")).toContainText("background-color");
		await page.keyboard.press("Enter");
		await expect(editor).toContainText('<p class="md:bg-rose-500');
	});
});

test.describe("Presentation mode", () => {
	test("applies a custom theme after opening before theme CSS finishes loading", async ({
		page,
	}) => {
		await openNewPresentation(page, "Delayed Theme Test");
		await waitForSidebar(page);

		let releaseCss!: () => void;
		const cssBlocked = new Promise<void>((resolve) => {
			releaseCss = resolve;
		});
		await page
			.context()
			.route(/\/api\/v1\/projects\/[^/]+\/files\/race-theme\.css$/, async (route) => {
				await cssBlocked;
				await route.continue();
			});

		await page.getByRole("button", { name: "Upload file" }).click();
		await page.locator('input[type="file"]').setInputFiles({
			name: "race-theme.css",
			mimeType: "text/css",
			buffer: Buffer.from(
				"/* @theme race-theme */\nsection { background: rgb(1, 2, 3); color: rgb(250, 251, 252); }",
			),
		});
		await page.getByRole("button", { name: "Upload", exact: true }).click();
		await expect(page.getByRole("button", { name: "race-theme.css" })).toBeVisible({
			timeout: 5_000,
		});

		const editor = page.locator(".cm-content");
		await expect(editor).toBeVisible({ timeout: 10_000 });
		await editor.click();
		await page.keyboard.press("ControlOrMeta+A");
		await page.keyboard.type("---\nmarp: true\ntheme: race-theme\n---\n\n# Race Theme");

		const presentationUrl = page.url();
		const presentationPage = await page.context().newPage();
		await presentationPage.goto(`${presentationUrl}?mode=present`);
		const presentationFrame = presentationPage.frameLocator('iframe[title="Presentation"]');
		await expect(presentationFrame.getByRole("heading", { name: "Race Theme" })).toBeVisible({
			timeout: 10_000,
		});

		releaseCss();

		await expect(presentationFrame.locator("section").first()).toHaveCSS(
			"background-color",
			"rgb(1, 2, 3)",
		);
		await presentationPage.close();
	});

	test("start and end a presentation", async ({ page }) => {
		await openNewPresentation(page, "Presentation Mode Test");

		await waitForSidebar(page);

		await page.getByRole("button", { name: "Present", exact: true }).click();
		await expect(page).toHaveURL(/mode=present/);

		await expect(page.getByRole("button", { name: "End presentation" })).toBeVisible();
		await expect(page.getByRole("button", { name: "Next" })).toBeVisible();
		await expect(page.getByRole("button", { name: "Previous" })).toBeVisible();

		await expect(page.getByRole("button", { name: "Next" })).toBeEnabled({ timeout: 15_000 });
		await page.getByRole("button", { name: "Next" }).click();
		await expect(page.getByText(/Slide 2/)).toBeVisible();

		await page.getByRole("button", { name: "Previous" }).click();
		await expect(page.getByText(/Slide 1/)).toBeVisible();

		await page.getByRole("button", { name: "End presentation" }).click();
		await expect(page).not.toHaveURL(/mode=present/);
		await expect(page.locator(".cm-editor")).toBeVisible();
	});

	test("shares a demo and returns to the slide without leaving audience fullscreen", async ({
		page,
	}) => {
		type DemoTestWindow = Window & { demoCaptureTrack?: MediaStreamTrack };
		await page.addInitScript(() => {
			let attempts = 0;
			navigator.mediaDevices.getDisplayMedia = () => {
				if (attempts++ === 0) {
					return Promise.reject(new DOMException("Picker canceled", "NotAllowedError"));
				}

				const canvas = document.createElement("canvas");
				const stream = canvas.captureStream();
				canvas.getContext("2d")!.fillRect(0, 0, canvas.width, canvas.height);
				const [track] = stream.getVideoTracks();
				(window as DemoTestWindow).demoCaptureTrack = track;
				return Promise.resolve(stream);
			};
		});

		await openNewPresentation(page, "Fullscreen Demo Test");
		await waitForSidebar(page);
		await page.getByRole("button", { name: "Present", exact: true }).click();
		const audienceOpened = page.waitForEvent("popup");
		await page.getByRole("button", { name: "Open clean screen" }).click();
		const audience = await audienceOpened;
		const slide = audience.frameLocator('iframe[title="Presentation"]').locator("section").first();
		await expect(slide).toBeVisible();
		await page.bringToFront();
		await page.getByRole("button", { name: "Toggle fullscreen" }).click();
		const isFullscreen = () => audience.evaluate(() => Boolean(document.fullscreenElement));
		await expect.poll(isFullscreen).toBe(true);

		const demo = audience.getByLabel("Shared live demo");
		const demoPlaceholder = audience.getByText("Live demo", { exact: true });
		const start = page.getByRole("button", { name: "Start live demo" });
		await page.bringToFront();
		await start.click();
		await expect(demo).toHaveCount(0);
		await expect(demoPlaceholder).toHaveCount(0);
		await expect(start).toBeVisible();

		await start.click();
		await expect(demo).toBeVisible();
		await expect
			.poll(() => demo.evaluate((video: HTMLVideoElement) => video.videoWidth))
			.toBeGreaterThan(0);
		await expect.poll(isFullscreen).toBe(true);

		await page.keyboard.press("b");
		await expect(audience.getByText("Presentation paused")).toBeVisible();
		await expect(demo).toBeHidden();
		const independentViewer = await page.context().newPage();
		await independentViewer.goto(audience.url());
		await expect(independentViewer.getByText("Presentation paused")).toBeVisible();
		await expect(independentViewer.getByLabel("Shared live demo")).toHaveCount(0);
		const secondPresenter = await page.context().newPage();
		await secondPresenter.goto(page.url());
		await expect(secondPresenter.getByText(/Audience screen is blanked/)).toBeVisible();
		await expect(secondPresenter.getByRole("button", { name: "End live demo" })).toBeVisible();
		await expect(demo).toBeHidden();
		await page.bringToFront();
		await page.keyboard.press("b");
		await expect(demo).toBeVisible();
		await expect(independentViewer.getByText("Presentation paused")).toHaveCount(0);
		await expect(independentViewer.getByText("Live demo", { exact: true })).toBeVisible();
		await expect(secondPresenter.getByText(/Live demo running/)).toBeVisible();
		await expect(page.getByRole("button", { name: "End live demo" })).toBeVisible();

		await page.evaluate(() => {
			const track = (window as DemoTestWindow).demoCaptureTrack!;
			track.stop();
			track.dispatchEvent(new Event("ended"));
		});
		await expect(demo).toHaveCount(0);
		await expect(demoPlaceholder).toHaveCount(0);
		await expect(independentViewer.getByText("Live demo", { exact: true })).toHaveCount(0);
		await expect(secondPresenter.getByRole("button", { name: "Start live demo" })).toBeVisible();
		await expect(start).toBeVisible();
		await expect(slide).toBeVisible();
		await expect.poll(isFullscreen).toBe(true);

		await start.click();
		await expect(demo).toBeVisible();
		await audience.bringToFront();
		await audience.keyboard.press("l");
		await expect(demo).toHaveCount(0);
		await expect.poll(isFullscreen).toBe(true);
		await expect
			.poll(() => page.evaluate(() => (window as DemoTestWindow).demoCaptureTrack?.readyState))
			.toBe("ended");

		await page.bringToFront();
		await start.click();
		await expect(demo).toBeVisible();
		await secondPresenter.getByRole("button", { name: "End live demo" }).click();
		await expect(demo).toHaveCount(0);
		await expect(start).toBeVisible();
		await expect(independentViewer.getByText("Live demo", { exact: true })).toHaveCount(0);
		await secondPresenter.close();

		await page.reload();
		await expect(start).toBeVisible();
		await expect(
			page
				.frameLocator('iframe[title="Presentation"]')
				.getByRole("heading", { name: "Fullscreen Demo Test" }),
		).toBeVisible();
		await page.bringToFront();
		await page.keyboard.press("f");
		await expect.poll(isFullscreen).toBe(false);

		await audience.evaluate(() => {
			Element.prototype.requestFullscreen = () =>
				Promise.reject(new TypeError("Fullscreen activation required"));
		});
		const fullscreenPrompt = audience.getByText("Click to enter fullscreen");
		await page.keyboard.press("f");
		await expect(fullscreenPrompt).toBeVisible();
		await page.keyboard.press("f");
		await expect(fullscreenPrompt).toHaveCount(0);

		await start.click();
		await expect(start).toBeVisible();
		await start.click();
		await expect(demo).toBeVisible();
		await audience.close();
		await expect(start).toBeVisible();
		await expect
			.poll(() => page.evaluate(() => (window as DemoTestWindow).demoCaptureTrack?.readyState))
			.toBe("ended");
		await expect(independentViewer.getByText("Live demo", { exact: true })).toHaveCount(0);
	});

	test("ends a live demo with L in the floating controls", async ({ page }) => {
		await page.addInitScript(() => {
			Object.defineProperty(window, "documentPictureInPicture", {
				value: {
					requestWindow: () => Promise.resolve(window.open("about:blank", "_blank", "popup")),
				},
			});
		});
		await openNewPresentation(page, "Floating Demo Shortcuts");
		await waitForSidebar(page);
		await page.getByRole("button", { name: "Present", exact: true }).click();
		const start = page.getByRole("button", { name: "Start live demo" });
		const controlsOpened = page.waitForEvent("popup");
		await start.click();
		const controls = await controlsOpened;
		await expect(controls.getByRole("button", { name: "Back to presentation" })).toBeVisible();
		await controls.bringToFront();
		const controlsClosed = controls.waitForEvent("close");
		await controls.keyboard.down("l");
		await controlsClosed;
		await expect(start).toBeVisible();

		await page.bringToFront();
		await page.keyboard.press("f");
		const isFullscreen = () => page.evaluate(() => Boolean(document.fullscreenElement));
		await expect.poll(isFullscreen).toBe(true);
		await page.keyboard.press("f");
		await expect.poll(isFullscreen).toBe(false);
	});

	test("Escape key exits presentation mode", async ({ page }) => {
		await openNewPresentation(page, "Escape Test");

		await expect(page.getByRole("button", { name: "Present", exact: true })).toBeVisible({
			timeout: 10_000,
		});

		await page.getByRole("button", { name: "Present", exact: true }).click();
		await expect(page).toHaveURL(/mode=present/);
		await expect(page.getByRole("button", { name: "End presentation" })).toBeVisible();

		await page.keyboard.press("Escape");
		await expect(page).not.toHaveURL(/mode=present/);
	});

	test("keeps presenter and clean screen synced when the collab WebSocket drops", async ({
		page,
		context,
	}) => {
		let blockCollabSockets = false;
		const activeSockets = new Set<{ close: () => void }>();
		await context.routeWebSocket("**/api/v1/collab", (ws) => {
			if (blockCollabSockets) {
				ws.close({ code: 4000 });
				return;
			}
			const server = ws.connectToServer();
			const entry = {
				close: () => {
					ws.close({ code: 4000 });
					server.close();
				},
			};
			activeSockets.add(entry);
			ws.onClose(() => {
				activeSockets.delete(entry);
			});
		});

		await openNewPresentation(page, "WebSocket Drop Sync Test");
		await waitForSidebar(page);

		await page
			.locator(".cm-content")
			.fill("# Slide One\n\n---\n\n# Slide Two\n\n---\n\n# Slide Three");
		await expect(
			page
				.frameLocator('iframe[title="Marp preview"]')
				.getByRole("heading", { name: "Slide Three" }),
		).toBeAttached({ timeout: 10_000 });

		await page.getByRole("button", { name: "Present", exact: true }).click();
		await expect(page.getByText("Slide 1/3", { exact: true })).toBeVisible();

		const audienceOpened = page.waitForEvent("popup");
		await page.getByRole("button", { name: "Open clean screen" }).click();
		const audience = await audienceOpened;
		const audienceFrame = audience.frameLocator('iframe[title="Presentation"]');
		await expect(audienceFrame.getByRole("heading", { name: "Slide One" })).toBeVisible();

		// Cut off every collab WebSocket in this browser context and block reconnects.
		blockCollabSockets = true;
		for (const socket of activeSockets) {
			socket.close();
		}

		await page.bringToFront();
		await page.getByRole("button", { name: "Next", exact: true }).click();
		await expect(page.getByText("Slide 2/3", { exact: true })).toBeVisible();
		await expect(audienceFrame.getByRole("heading", { name: "Slide Two" })).toBeVisible();

		await audience.bringToFront();
		await audience.keyboard.press("ArrowRight");
		await expect(audienceFrame.getByRole("heading", { name: "Slide Three" })).toBeVisible();
		await expect(page.getByText("Slide 3/3", { exact: true })).toBeVisible();

		// Keep blanking active while opening a second clean screen so the URL cannot supply it,
		// proving BroadcastChannel sync-request delivers live state without any WebSocket.
		await page.bringToFront();
		await page.keyboard.press("b");
		await expect(audience.getByText("Presentation paused")).toBeVisible();

		const secondAudienceOpened = page.waitForEvent("popup");
		await page.getByRole("button", { name: "Open clean screen" }).click();
		const secondAudience = await secondAudienceOpened;
		await expect(secondAudience.getByText("Presentation paused")).toBeVisible();

		await page.bringToFront();
		await page.keyboard.press("b");
		await expect(audience.getByText("Presentation paused")).toHaveCount(0);
		await expect(secondAudience.getByText("Presentation paused")).toHaveCount(0);

		blockCollabSockets = false;
		await secondAudience.close();
		await audience.close();
	});
});

test.describe("Dashboard: card actions", () => {
	test("rename a presentation from the card", async ({ page }) => {
		const ORIGINAL = "Card Rename Original";
		const RENAMED = "Card Rename Updated";
		await seedPresentation(page, ORIGINAL);
		await page.goto("/");

		await page.getByRole("button", { name: `Rename ${ORIGINAL}` }).click();
		await expect(page.getByRole("heading", { name: "Rename Presentation" })).toBeVisible();

		await page.getByRole("dialog").getByLabel("Name").fill(RENAMED);
		await page.getByRole("button", { name: "Rename" }).click();

		await expect(page.getByRole("dialog")).not.toBeVisible();
		await expect(page.getByRole("link", { name: new RegExp(RENAMED) })).toBeVisible();
	});

	test("rename submit button is disabled when name is unchanged", async ({ page }) => {
		const NAME = "Rename Unchanged Test";
		await seedPresentation(page, NAME);
		await page.goto("/");

		await page.getByRole("button", { name: `Rename ${NAME}` }).click();
		await expect(page.getByRole("heading", { name: "Rename Presentation" })).toBeVisible();

		await expect(page.getByRole("button", { name: "Rename" })).toBeDisabled();
	});

	test("cancel rename keeps the original name", async ({ page }) => {
		const NAME = "Cancel Rename Test";
		await seedPresentation(page, NAME);
		await page.goto("/");

		await page.getByRole("button", { name: `Rename ${NAME}` }).click();
		await expect(page.getByRole("heading", { name: "Rename Presentation" })).toBeVisible();
		await page.getByRole("button", { name: "Cancel" }).click();

		await expect(page.getByRole("dialog")).not.toBeVisible();
		await expect(page.getByRole("link", { name: new RegExp(NAME) })).toBeVisible();
	});

	test("delete a presentation from the card", async ({ page }) => {
		const NAME = "Card Delete Test";
		await seedPresentation(page, NAME);
		await page.goto("/");
		await expect(page.getByRole("link", { name: new RegExp(NAME) })).toBeVisible();

		await page.getByRole("button", { name: `Delete ${NAME}` }).click();
		await expect(page.getByRole("heading", { name: "Delete Presentation" })).toBeVisible();
		await page.getByRole("button", { name: "Delete" }).click();

		await expect(page.getByRole("dialog")).not.toBeVisible();
		await expect(page.getByRole("link", { name: new RegExp(NAME) })).not.toBeVisible();
	});

	test("cancel delete keeps the presentation", async ({ page }) => {
		const NAME = "Cancel Delete Test";
		await seedPresentation(page, NAME);
		await page.goto("/");

		await page.getByRole("button", { name: `Delete ${NAME}` }).click();
		await expect(page.getByRole("heading", { name: "Delete Presentation" })).toBeVisible();
		await page.getByRole("button", { name: "Cancel" }).click();

		await expect(page.getByRole("dialog")).not.toBeVisible();
		await expect(page.getByRole("link", { name: new RegExp(NAME) })).toBeVisible();
	});
});

test.describe("Editor: settings panel", () => {
	test.beforeEach(async ({ page }) => {
		await openNewPresentation(page, "Settings Panel Test");
		await waitForSidebar(page);
		await page
			.getByRole("button", { name: /^Settings/ })
			.first()
			.click();
		await expect(page.getByLabel("Project name")).toBeVisible({ timeout: 5_000 });
	});

	test("settings panel shows the current project name", async ({ page }) => {
		await expect(page.getByLabel("Project name")).toHaveValue("Settings Panel Test");
	});

	test("rename project from settings panel saves the new name", async ({ page }) => {
		const input = page.getByLabel("Project name");
		await input.fill("Settings Panel Renamed");
		await page.getByRole("button", { name: "Save", exact: true }).click();
		await expect(input).toHaveValue("Settings Panel Renamed", { timeout: 5_000 });
	});

	test("delete presentation from danger zone navigates to dashboard", async ({ page }) => {
		await page.getByRole("button", { name: "Delete presentation" }).click();
		await expect(page.getByRole("heading", { name: "Delete Presentation" })).toBeVisible();
		await page.getByRole("button", { name: "Delete" }).click();

		await expect(page).toHaveURL("/", { timeout: 10_000 });
		await expect(page.getByRole("heading", { name: "Presentations", exact: true })).toBeVisible();
	});
});

test.describe("Editor: file upload", () => {
	test.beforeEach(async ({ page }) => {
		await openNewPresentation(page, "Upload Test");
		await waitForSidebar(page);
	});

	test("upload a CSS file and it appears in the sidebar", async ({ page }) => {
		await page.getByRole("button", { name: "Upload file" }).click();
		await expect(page.getByRole("heading", { name: "Upload File" })).toBeVisible();

		await page.locator('input[type="file"]').setInputFiles({
			name: "theme.css",
			mimeType: "text/css",
			buffer: Buffer.from("body { color: red; }"),
		});
		await expect(page.getByText("theme.css")).toBeVisible();

		await page.getByRole("button", { name: "Upload", exact: true }).click();
		await expect(page.getByRole("dialog")).not.toBeVisible();
		await expect(page.getByRole("button", { name: "theme.css" })).toBeVisible({ timeout: 5_000 });
	});

	test("drop a file on a sidebar folder and it appears inside the folder", async ({ page }) => {
		await page.getByRole("button", { name: "New folder" }).click();
		await page.getByLabel("Folder name").fill("drop-assets");
		await page.getByRole("button", { name: "Create" }).click();
		await expect(page.getByRole("dialog")).not.toBeVisible();
		await expect(page.getByRole("button", { name: "drop-assets" })).toBeVisible();

		await dropFileOnSidebarButton(page, "drop-assets", {
			name: "folder-theme.css",
			mimeType: "text/css",
			content: "section { color: blue; }",
		});

		await expect(page.getByRole("button", { name: "folder-theme.css" })).not.toBeVisible();
		await page.getByRole("button", { name: "drop-assets" }).click();
		await expect(page.getByRole("button", { name: "folder-theme.css" })).toBeVisible({
			timeout: 5_000,
		});
	});

	test("cancel upload closes the dialog without adding a file", async ({ page }) => {
		await page.getByRole("button", { name: "Upload file" }).click();
		await expect(page.getByRole("heading", { name: "Upload File" })).toBeVisible();
		await page.getByRole("button", { name: "Cancel" }).click();
		await expect(page.getByRole("dialog")).not.toBeVisible();
	});

	test("upload button is disabled until a file is selected", async ({ page }) => {
		await page.getByRole("button", { name: "Upload file" }).click();
		await expect(page.getByRole("button", { name: "Upload", exact: true })).toBeDisabled();
	});
});

test.describe("Editor: export", () => {
	test("export project as ZIP triggers a download", async ({ page }) => {
		await openNewPresentation(page, "Export Test");
		await waitForSidebar(page);

		const [download] = await Promise.all([
			page.waitForEvent("download"),
			page.getByRole("button", { name: "Export project as ZIP" }).click(),
		]);
		expect(download.suggestedFilename()).toMatch(/\.zip$/);
	});
});

test.describe("Editor: outline panel", () => {
	test.beforeEach(async ({ page }) => {
		await openNewPresentation(page, "Outline Test");
	});

	test("shows 'No headings' message when file has no headings", async ({ page }) => {
		const editor = page.locator(".cm-content");
		await expect(editor).toBeVisible({ timeout: 10_000 });
		await editor.click();
		await page.keyboard.press("ControlOrMeta+A");
		await page.keyboard.type("Just plain text, no headings here.");

		await page
			.getByRole("button", { name: /^Outline/ })
			.first()
			.click();
		await expect(page.getByText("No headings in this file")).toBeVisible({ timeout: 5_000 });
	});

	test("lists headings extracted from the markdown content", async ({ page }) => {
		const editor = page.locator(".cm-content");
		await expect(editor).toBeVisible({ timeout: 10_000 });
		await editor.click();
		await page.keyboard.press("ControlOrMeta+A");
		await page.keyboard.type("# Introduction\n\n## Background\n\n# Conclusion");

		await page
			.getByRole("button", { name: /^Outline/ })
			.first()
			.click();
		await expect(page.getByRole("button", { name: "Introduction" })).toBeVisible({
			timeout: 5_000,
		});
		await expect(page.getByRole("button", { name: "Background" })).toBeVisible();
		await expect(page.getByRole("button", { name: "Conclusion" })).toBeVisible();
	});

	test("shows presenter badges and tooltips in outline and slide overview", async ({ page }) => {
		await waitForSidebar(page);
		const editor = page.locator(".cm-content");
		await expect(editor).toBeVisible({ timeout: 10_000 });
		await editor.fill(
			"<!-- presenter: Test User -->\n\n# Opening\n\n---\n\n<!-- presenter: Bob -->\n\n# Demo\n\n---\n\n# Closing",
		);

		await page
			.getByRole("button", { name: /^Outline/ })
			.first()
			.click();
		const opening = page.getByRole("button", { name: /Opening/ });
		const demo = page.getByRole("button", { name: /Demo/ });
		const closing = page.getByRole("button", { name: /Closing/ });

		await expect(opening.getByRole("img", { name: "Presenter: Test User" })).toBeVisible({
			timeout: 5_000,
		});
		const outlineBob = demo.getByRole("img", { name: "Presenter: Bob" });
		await expect(outlineBob).toBeVisible();
		await expect(closing.getByRole("img")).toHaveCount(0);
		await outlineBob.hover();
		await expect(page.getByText("Presenter: Bob", { exact: true })).toBeVisible();

		await page
			.getByRole("button", { name: /^Slides \(/ })
			.first()
			.click();
		const overview = page.frameLocator('iframe[title="Slide overview"]');
		const slideTestUser = overview.getByRole("img", { name: "Presenter: Test User" });
		const slideBob = overview.getByRole("img", { name: "Presenter: Bob" });
		await expect(slideTestUser).toBeVisible();
		// Matches the 1x1 data-URI avatar fixture configured in e2e/global-setup.ts.
		await expect(slideTestUser).toHaveClass(/has-image/);
		await expect(slideBob).toBeVisible();
		await expect(overview.locator(".thumb-presenter")).toHaveCount(2);
		await expect(
			overview.getByRole("button", { name: "Jump to slide 2", exact: true }),
		).toHaveAttribute("aria-describedby", "thumb-presenter-1");
		await expect(
			overview.getByRole("button", { name: "Jump to slide 3", exact: true }),
		).not.toHaveAttribute("aria-describedby");

		await slideBob.hover();
		await expect(page.getByText("Presenter: Bob", { exact: true })).toBeVisible();
		await slideBob.click();
		await expect(
			overview.getByRole("button", { name: "Jump to slide 2", exact: true }),
		).toHaveAttribute("aria-current", "true");
		await expect(page.getByText("Presenter: Bob", { exact: true })).toBeHidden();
	});

	test("splits slides between presenters by speaking time", async ({ page }, testInfo) => {
		await waitForSidebar(page);
		const editor = page.locator(".cm-content");
		await editor.fill(
			"---\nmarp: true\n---\n\n# Welcome\n\n---\n\n<!-- presenter: Name -->\n\n# Goals\n\nText\n\n---\n\n# Design\n\nText\n\n---\n\n# Results\n\nText\n\n---\n\n<!-- demo: Login -->\n\n# Login",
		);
		await page
			.getByRole("button", { name: /^Slides \(/ })
			.first()
			.click();
		const overview = page.frameLocator('iframe[title="Slide overview"]');
		await expect(overview.locator(".thumb-slide")).toHaveCount(5);
		await page.getByRole("button", { name: "Split between presenters" }).click();

		const dialog = page.getByRole("dialog", { name: "Split between presenters" });
		await expect(dialog.getByRole("listitem")).toHaveCount(1);
		await dialog.getByLabel("Add a presenter").fill("Bob");
		await dialog.getByLabel("Add a presenter").press("Enter");
		const rows = dialog.getByRole("listitem");
		await expect(rows.nth(0)).toContainText("Test User");
		await expect(rows.nth(0)).toContainText("Slides 1–4");
		await expect(rows.nth(1)).toContainText("Slide 5");
		await testInfo.attach("Split between presenters", {
			body: await page.screenshot({ animations: "disabled" }),
			contentType: "image/png",
		});

		const bobShare = dialog.getByLabel("Speaking share of Bob in percent");
		await bobShare.fill("0");
		await expect(dialog.getByRole("button", { name: "Split slides" })).toBeDisabled();
		await bobShare.fill("100");
		await dialog.getByRole("button", { name: "Split slides" }).click();
		await expect(dialog).toBeHidden();
		await expect(overview.getByRole("img", { name: "Presenter: Test User" })).toHaveCount(4);
		await expect(overview.getByRole("img", { name: "Presenter: Bob" })).toHaveCount(1);
		await expect(editor).not.toContainText("presenter: Name");

		await editor.press("ControlOrMeta+z");
		await expect(overview.locator(".thumb-presenter")).toHaveCount(1);
		await expect(editor).toContainText("presenter: Name");
	});

	test("updates slide presenter badges when collaborators load late and falls back on broken avatars", async ({
		page,
	}) => {
		const validAvatar = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";
		const brokenAvatar = "https://invalid.example/broken-avatar.png";
		let releaseCollaborators!: () => void;
		const collaboratorsGate = new Promise<void>((resolve) => {
			releaseCollaborators = resolve;
		});

		await page.route(brokenAvatar, (route) => route.abort("failed"));
		await page.route("**/api/v1/projects/*/collaborators", async (route) => {
			if (route.request().method() !== "GET") {
				await route.continue();
				return;
			}
			await collaboratorsGate;
			await route.fulfill({
				json: {
					owner: { userId: "owner-1", userName: "Test User", userImage: validAvatar },
					collaborators: [
						{
							projectId: "proj-1",
							userId: "user-2",
							readOnly: false,
							sharedAt: new Date().toISOString(),
							userName: "Bob",
							userImage: validAvatar,
						},
						{
							projectId: "proj-1",
							userId: "user-3",
							readOnly: false,
							sharedAt: new Date().toISOString(),
							userName: "Carol",
							userImage: brokenAvatar,
						},
					],
				},
			});
		});

		await page.reload();
		await waitForSidebar(page);
		const editor = page.locator(".cm-content");
		await expect(editor).toBeVisible({ timeout: 10_000 });
		await editor.fill(
			"<!-- presenter: Bob -->\n\n# First\n\n---\n\n<!-- presenter: Carol -->\n\n# Second",
		);

		await page
			.getByRole("button", { name: /^Slides \(/ })
			.first()
			.click();
		const overview = page.frameLocator('iframe[title="Slide overview"]');
		const slideBob = overview.getByRole("img", { name: "Presenter: Bob" });
		const slideCarol = overview.getByRole("img", { name: "Presenter: Carol" });

		// Before collaborators resolve, Bob renders initials without an avatar image.
		await expect(slideBob).toBeVisible();
		await expect(slideBob).not.toHaveClass(/has-image/);
		await expect(slideCarol).toBeVisible();

		// Release /collaborators without editing the deck to exercise overview-set-presenters.
		releaseCollaborators();
		await expect(slideBob).toHaveClass(/has-image/, { timeout: 5_000 });
		await expect(slideCarol).not.toHaveClass(/has-image/);
		await expect(slideCarol.locator("img")).toHaveCount(0);
	});
});

test.describe("Editor: search panel", () => {
	test.beforeEach(async ({ page }) => {
		await openNewPresentation(page, "Search Test");

		const editor = page.locator(".cm-content");
		await expect(editor).toBeVisible({ timeout: 10_000 });
		await editor.click();
		await page.keyboard.press("ControlOrMeta+A");
		await page.keyboard.type("Hello world\n\nHello again");

		await page
			.getByRole("button", { name: /^Search/ })
			.first()
			.click();
		await expect(page.getByRole("textbox", { name: "Find", exact: true })).toBeVisible({
			timeout: 5_000,
		});
	});

	test("shows zero matches before a search is run", async ({ page }) => {
		await expect(page.getByText("0 matches")).toBeVisible();
	});

	test("find returns matches for text present in the file", async ({ page }) => {
		await page.getByRole("textbox", { name: "Find", exact: true }).fill("Hello");
		await page.getByRole("button", { name: "Find", exact: true }).click();
		await expect(page.getByText("2 matches")).toBeVisible({ timeout: 5_000 });
	});

	test("find returns zero matches for text not in the file", async ({ page }) => {
		await page.getByRole("textbox", { name: "Find", exact: true }).fill("zzznomatch");
		await page.getByRole("button", { name: "Find", exact: true }).click();
		await expect(page.getByText("0 matches")).toBeVisible({ timeout: 5_000 });
	});
});

test.describe("Editor: collaboration", () => {
	test.beforeEach(async ({ page }) => {
		await openNewPresentation(page, "Collab Test");
		await waitForSidebar(page);
	});

	test("opens the Manage Collaboration dialog", async ({ page }) => {
		await page.getByRole("button", { name: "Share document" }).click();
		await expect(page.getByRole("heading", { name: "Manage Collaboration" })).toBeVisible();
		await expect(page.getByRole("combobox", { name: "Search by name or email" })).toBeVisible();
	});

	test("Add button is disabled with invalid email and enabled with valid email", async ({
		page,
	}) => {
		await page.getByRole("button", { name: "Share document" }).click();
		await expect(page.getByRole("heading", { name: "Manage Collaboration" })).toBeVisible();

		const addButton = page.getByRole("button", { name: "Add" });
		await expect(addButton).toBeDisabled();

		const picker = page.getByRole("combobox", { name: "Search by name or email" });
		await picker.pressSequentially("not-an-email");
		await expect(page.getByText("No matching people")).toBeVisible();
		await picker.press("Escape");
		await expect(addButton).toBeDisabled();

		await picker.press("ControlOrMeta+A");
		await picker.press("Backspace");
		await picker.pressSequentially("valid@example.com");
		await expect(addButton).toBeEnabled();
	});

	test("searches by name and adds the selected collaborator", async ({ page }) => {
		const candidate = { name: "Taylor Nguyen", email: "taylor@example.com" };
		await page.route("**/collaborators/candidates?*", async (route) => {
			const query = new URL(route.request().url()).searchParams.get("q");
			await route.fulfill({ json: query === "Taylor" ? [candidate] : [] });
		});
		await page.route("**/collaborators", async (route) => {
			if (route.request().method() !== "POST") {
				await route.continue();
				return;
			}
			await route.fulfill({ json: { success: true } });
		});

		await page.getByRole("button", { name: "Share document" }).click();
		const picker = page.getByRole("combobox", { name: "Search by name or email" });
		await picker.pressSequentially("Taylor");
		await expect(
			page.getByRole("option", { name: /Taylor Nguyen.*taylor@example.com/ }),
		).toBeVisible();
		await picker.press("ArrowDown");
		await picker.press("Enter");
		await expect(picker).toHaveValue(candidate.email);

		const added = page.waitForRequest(
			(request) => request.method() === "POST" && request.url().endsWith("/collaborators"),
		);
		await page.getByRole("button", { name: "Add", exact: true }).click();
		expect((await added).postDataJSON()).toEqual({ email: candidate.email, readOnly: true });
		await expect(picker).toHaveValue("");
	});

	test("undoes only the user's own edits", async ({ page, browser }) => {
		const editor = page.locator(".cm-content");
		await editor.fill("# My heading");

		const collaboratorContext = await browser.newContext({
			storageState: AUTH_STATE_PATH,
		});
		const collaboratorPage = await collaboratorContext.newPage();
		try {
			await collaboratorPage.goto(page.url());
			const collaboratorEditor = collaboratorPage.locator(".cm-content");
			await expect(collaboratorEditor).toContainText("My heading");
			await collaboratorEditor.press("ControlOrMeta+End");
			await collaboratorEditor.pressSequentially(" and their text");
			await expect(editor).toContainText("My heading and their text");

			await editor.press("ControlOrMeta+z");
			await expect(editor).not.toContainText("My heading");
			await expect(editor).toContainText("and their text");
			await expect(collaboratorEditor).not.toContainText("My heading");
			await expect(collaboratorEditor).toContainText("and their text");

			await editor.press("ControlOrMeta+Shift+Z");
			await expect(editor).toContainText("My heading and their text");
		} finally {
			await collaboratorContext.close();
		}
	});

	test("does not show the current user's own file presence in the sidebar", async ({
		page,
		browser,
	}) => {
		await page.getByRole("button", { name: "New file" }).click();
		await fillNewFileName(page, MARKDOWN_FILE_NAME);
		await page.getByRole("button", { name: "Create" }).click();
		await expect(page.getByRole("dialog")).not.toBeVisible();
		await expect(page.getByRole("button", { name: MARKDOWN_FILE_NAME })).toBeVisible();

		const collaboratorContext = await browser.newContext({
			storageState: AUTH_STATE_PATH,
		});
		const collaboratorPage = await collaboratorContext.newPage();
		try {
			await collaboratorPage.goto(page.url());
			await waitForSidebar(collaboratorPage);
			await collaboratorPage.getByRole("button", { name: MARKDOWN_FILE_NAME }).click();
			await expect(collaboratorPage.getByText(`Active file: ${MARKDOWN_FILE_NAME}`)).toBeVisible();

			const fileRow = page.locator('[data-sidebar="menu-item"]').filter({
				has: page.getByRole("button", { name: MARKDOWN_FILE_NAME }),
			});
			await expect(fileRow.getByLabel(`Users viewing ${MARKDOWN_FILE_NAME}: Test User`)).toBeHidden(
				{ timeout: 10_000 },
			);
		} finally {
			await collaboratorContext.close();
		}
	});
});

test.describe("Presentation mode: slide counter and timer", () => {
	test.beforeEach(async ({ page }) => {
		const editorErrors: string[] = [];
		page.on("console", (message) => {
			if (message.text().includes("CodeMirror plugin crashed")) {
				editorErrors.push(message.text());
			}
		});
		await openNewPresentation(page, "Counter Timer Test");

		const editor = page.locator(".cm-content");
		await expect(editor).toBeVisible({ timeout: 10_000 });
		await editor.click();
		await page.keyboard.press("ControlOrMeta+A");
		await page.keyboard.type(
			"<!-- presenter: Test User -->\n\n<!-- Open with the key point -->\n\n# Slide 1\n\n---\n\n<!-- presenter: Bob -->\n\n# Slide 2\n\n---\n\n<!-- presenter: Bob -->\n\n# Slide 3",
		);

		await expect(
			page
				.frameLocator('iframe[title="Marp preview"]')
				.getByRole("heading", { name: "Slide 3", exact: true }),
		).toBeVisible();

		expect(editorErrors).toEqual([]);

		await page.getByRole("button", { name: "Present", exact: true }).click();
		await expect(page).toHaveURL(/mode=present/);
		await expect(page.getByRole("button", { name: "Next" })).toBeEnabled({ timeout: 15_000 });
	});

	test("slide counter resets to slide 1 when clicked", async ({ page }) => {
		await page.getByRole("button", { name: "Next" }).click();
		await expect(page.getByText(/Slide 2/)).toBeVisible();

		await page.getByRole("button", { name: /Slide 2\// }).click();
		await expect(page.getByText(/Slide 1\//)).toBeVisible();
	});

	test("timer display is visible in presentation mode", async ({ page }) => {
		await expect(page.getByText(/^\d+:\d{2}$/)).toBeVisible({ timeout: 5_000 });
	});

	test("shows the current presenter and an upcoming handoff", async ({ page }) => {
		const presenter = page.getByLabel("Presenter");

		await expect(presenter.getByText("Test User")).toBeVisible();
		await expect(presenter.getByRole("img", { name: "Test User avatar" })).toBeVisible();
		await expect(presenter.getByText("Up next")).toBeVisible();
		await expect(presenter.getByText("Bob")).toBeVisible();
		await expect(page.getByText("Open with the key point")).toBeVisible();

		await page.getByRole("button", { name: "Next" }).click();
		await expect(presenter.getByText("Bob")).toBeVisible();
		await expect(presenter.getByText("Up next")).toBeHidden();
	});
});

test.describe("Navigation", () => {
	test("back link navigates to the dashboard", async ({ page }) => {
		await openNewPresentation(page, "Nav Test");

		await page.getByRole("link", { name: "Back to presentations" }).click();
		await expect(page).toHaveURL("/");
		await expect(page.getByRole("heading", { name: "Presentations", exact: true })).toBeVisible();
		await expect(page.getByRole("link", { name: /Nav Test/ })).toBeVisible();
	});

	test("logout redirects to login page", async ({ page }) => {
		await page.goto("/");

		await page.getByRole("button", { name: "Logout" }).click();
		await expect(page).toHaveURL("/login?autoSignIn=false");
		await expect(page.getByRole("button", { name: "Sign in with Mock" })).toBeVisible();
	});
});
