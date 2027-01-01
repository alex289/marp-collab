import { after, before, describe, test } from "node:test";
import { deepEqual, equal, ok, rejects } from "node:assert/strict";
import { mkdtemp, rm, truncate } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire, syncBuiltinESMExports } from "node:module";
import type { RenderedPdfInput } from "../collab/marp-render.ts";

describe("Gotenberg PDF request", () => {
	let tempDir: string;
	let storage: typeof import("../projects/storage.ts");
	let renderPdfViaGotenberg: typeof import("./gotenberg.ts").renderPdfViaGotenberg;
	let renderSlideScreenshotViaGotenberg: typeof import("./gotenberg.ts").renderSlideScreenshotViaGotenberg;

	before(async () => {
		tempDir = await mkdtemp(join(tmpdir(), "gotenberg-test-"));
		process.env.DATA_PATH = tempDir;
		process.env.GOTENBERG_URL = "http://pdf.test:3000";
		storage = await import("../projects/storage.ts");
		({ renderPdfViaGotenberg, renderSlideScreenshotViaGotenberg } = await import("./gotenberg.ts"));
	});

	after(async () => {
		await rm(tempDir, { recursive: true, force: true });
		delete process.env.DATA_PATH;
		delete process.env.GOTENBERG_URL;
	});

	test("posts HTML, local assets, print options, and document metadata", async () => {
		await storage.saveProjectFile("pdf-request", "assets/local.png", new Uint8Array([1, 2, 3]));

		const rendered: RenderedPdfInput = {
			html: "<main>Quarterly Review</main>",
			css: "main { color: navy; }",
			assets: new Map([
				["assets/local.png", "asset0.png"],
				["assets/missing.png", "asset1.png"],
			]),
			title: "Quarterly Review",
			author: "Test Author",
			description: "Project status",
			keywords: ["one", "two"],
		};

		const originalFetch = globalThis.fetch;
		let capturedUrl: string | undefined;
		let capturedInit: RequestInit | undefined;
		globalThis.fetch = (input, init) => {
			capturedUrl =
				typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
			capturedInit = init;
			return Promise.resolve(new Response("pdf", { status: 200 }));
		};

		try {
			const response = await renderPdfViaGotenberg("pdf-request", "user-1", rendered);
			equal(await response.text(), "pdf");
		} finally {
			globalThis.fetch = originalFetch;
		}

		equal(capturedUrl, "http://pdf.test:3000/forms/chromium/convert/html");
		equal(capturedInit?.method, "POST");
		ok(capturedInit?.body instanceof FormData);

		const form = capturedInit.body;
		const uploadedFiles = form.getAll("files") as File[];
		deepEqual(
			uploadedFiles.map((file) => file.name),
			["index.html", "asset0.png"],
		);
		const indexHtml = await uploadedFiles[0]!.text();
		ok(indexHtml.includes("<main>Quarterly Review</main>"));
		// The policy precedes the deck's CSS so it covers every resource the CSS loads.
		ok(indexHtml.indexOf('http-equiv="Content-Security-Policy"') < indexHtml.indexOf("<style>"));
		deepEqual(Array.from(new Uint8Array(await uploadedFiles[1]!.arrayBuffer())), [1, 2, 3]);
		equal(form.get("printBackground"), "true");
		equal(form.get("preferCssPageSize"), "true");
		equal(form.get("emulatedMediaType"), "print");
		equal(form.get("waitDelay"), "2s");
		equal(form.get("nativeBookmarks"), "true");
		const stages = form.get("stages");
		ok(typeof stages === "string");
		deepEqual(JSON.parse(stages), [
			{
				op: "set-metadata",
				title: "Quarterly Review",
				creator: "Marp Collab",
				author: "Test Author",
				subject: "Project status",
				keywords: "one, two",
			},
		]);
	});

	test("allows exactly Marp's own inline script in the PDF policy", async () => {
		const { Marp } = await import("@marp-team/marp-core/full");
		const { createHash } = await import("node:crypto");
		const { PDF_CONTENT_SECURITY_POLICY } = await import("./gotenberg.ts");
		const html = new Marp().render("# Deck").html;
		const start = html.indexOf("<script>") + "<script>".length;
		const script = html.slice(start, html.indexOf("</script>", start));
		ok(script.length > 1000);
		const hash = createHash("sha256").update(script).digest("base64");
		ok(PDF_CONTENT_SECURITY_POLICY.includes(`script-src 'sha256-${hash}';`));
		ok(PDF_CONTENT_SECURITY_POLICY.startsWith("default-src 'none'"));
	});

	test("allows only local images and Marp's emoji images in the PDF policy", async () => {
		const { Marp } = await import("@marp-team/marp-core");
		const { PDF_CONTENT_SECURITY_POLICY } = await import("./gotenberg.ts");
		const directive = /img-src ([^;]+)/.exec(PDF_CONTENT_SECURITY_POLICY)?.[1];
		deepEqual(directive?.split(" "), ["file:", "data:", "https://cdn.jsdelivr.net/gh/jdecked/"]);
		for (const markdown of ["🎉", ":tada:"]) {
			const { html } = new Marp().render(markdown);
			ok(html.includes('src="https://cdn.jsdelivr.net/gh/jdecked/'), html);
		}
	});

	test("posts single-slide screenshot with CSP, inline script, dimensions, and only referenced assets", async () => {
		await storage.saveProjectFile("shot-request", "assets/used.png", new Uint8Array([4, 5, 6]));
		await storage.saveProjectFile("shot-request", "assets/unused.png", new Uint8Array([7, 8, 9]));

		const originalFetch = globalThis.fetch;
		let capturedUrl: string | undefined;
		let capturedInit: RequestInit | undefined;
		globalThis.fetch = (input, init) => {
			capturedUrl =
				typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
			capturedInit = init;
			return Promise.resolve(new Response(new Uint8Array([0xff, 0xd8, 0xff]), { status: 200 }));
		};

		try {
			const response = await renderSlideScreenshotViaGotenberg(
				"shot-request",
				"user-1",
				{
					html: '<svg data-marpit-svg="" viewBox="0 0 960 720"><foreignObject><section><img src="asset0.png" /></section></foreignObject></svg>',
					width: 960,
					height: 720,
				},
				"section { color: navy; }",
				new Map([
					["assets/used.png", "asset0.png"],
					["assets/unused.png", "asset1.png"],
				]),
				{ format: "jpeg" },
			);
			equal(response.status, 200);
		} finally {
			globalThis.fetch = originalFetch;
		}

		equal(capturedUrl, "http://pdf.test:3000/forms/chromium/screenshot/html");
		equal(capturedInit?.method, "POST");
		ok(capturedInit?.body instanceof FormData);

		const form = capturedInit.body;
		const uploadedFiles = form.getAll("files") as File[];
		deepEqual(
			uploadedFiles.map((file) => file.name),
			["index.html", "asset0.png"],
		);
		const indexHtml = await uploadedFiles[0]!.text();
		ok(indexHtml.includes('<div class="marpit"><svg data-marpit-svg=""'));
		ok(indexHtml.includes("<script>"));
		ok(indexHtml.indexOf('http-equiv="Content-Security-Policy"') < indexHtml.indexOf("<style>"));
		ok(
			indexHtml.indexOf("section { color: navy; }") <
				indexHtml.indexOf("margin: 0 !important; padding: 0 !important;"),
		);
		equal(form.get("width"), "960");
		equal(form.get("height"), "720");
		equal(form.get("clip"), "true");
		equal(form.get("format"), "jpeg");
		equal(form.get("quality"), "85");
		equal(form.get("optimizeForSpeed"), "true");
		equal(form.get("emulatedMediaType"), "screen");
		equal(form.get("waitDelay"), "1s");
	});

	function pdfInput(overrides: Partial<RenderedPdfInput> = {}): RenderedPdfInput {
		return {
			html: "<main>Deck</main>",
			css: "",
			assets: new Map(),
			title: "Deck",
			author: undefined,
			description: undefined,
			keywords: undefined,
			...overrides,
		};
	}

	test("keeps inlined CSS inside its style element", async () => {
		const originalFetch = globalThis.fetch;
		const forms: FormData[] = [];
		globalThis.fetch = (_input, init) => {
			forms.push(init?.body as FormData);
			return Promise.resolve(new Response("ok", { status: 200 }));
		};
		const css = 'a::after { content: "</STYLE><b>x</b>"; } /* </style > */';
		try {
			await renderPdfViaGotenberg("css-escape", "user-1", pdfInput({ css }));
			await renderSlideScreenshotViaGotenberg(
				"css-escape",
				"user-1",
				{ html: "<svg></svg>", width: 10, height: 10 },
				css,
				new Map(),
			);
		} finally {
			globalThis.fetch = originalFetch;
		}

		for (const form of forms) {
			const indexHtml = await (form.getAll("files")[0] as File).text();
			const styles = [...indexHtml.matchAll(/<style>([\s\S]*?)<\/style>/gi)].map(
				(match) => match[1],
			);
			ok(styles.includes('a::after { content: "<\\/STYLE><b>x</b>"; } /* <\\/style > */'));
		}
	});

	test("covers leave an export slot free and only start when idle", async (t) => {
		const { GotenbergBusyError, withCoverRenderSlot } = await import("./gotenberg.ts");
		t.mock.method(globalThis, "fetch", () => Promise.resolve(new Response("pdf")));
		await withCoverRenderSlot(async () => {
			await rejects(
				withCoverRenderSlot(() => Promise.resolve()),
				GotenbergBusyError,
			);
			equal((await renderPdfViaGotenberg("slots", "user-a", pdfInput())).status, 200);
		});
		const pdf = renderPdfViaGotenberg("slots", "user-a", pdfInput());
		await rejects(
			withCoverRenderSlot(() => Promise.resolve()),
			GotenbergBusyError,
		);
		await pdf;
	});

	test("allows each user one render at a time", async () => {
		const { GotenbergBusyError, MAX_CONCURRENT_GOTENBERG_RENDERS } = await import("./gotenberg.ts");
		equal(MAX_CONCURRENT_GOTENBERG_RENDERS, 2);
		const originalFetch = globalThis.fetch;
		const releases: Array<() => void> = [];
		globalThis.fetch = () =>
			new Promise((resolve) => {
				releases.push(() => resolve(new Response("ok", { status: 200 })));
			});

		try {
			const first = renderPdfViaGotenberg("slots", "user-a", pdfInput());
			await rejects(
				renderSlideScreenshotViaGotenberg(
					"slots",
					"user-a",
					{ html: "<svg></svg>", width: 10, height: 10 },
					"",
					new Map(),
				),
				(error) =>
					error instanceof GotenbergBusyError && /Another of your exports/.test(error.message),
			);
			const second = renderPdfViaGotenberg("slots", "user-b", pdfInput());
			await rejects(
				renderPdfViaGotenberg("slots", "user-c", pdfInput()),
				(error) => error instanceof GotenbergBusyError && /Too many exports/.test(error.message),
			);

			while (releases.length < 2) {
				await new Promise((resolve) => setImmediate(resolve));
			}
			for (const release of releases.splice(0)) {
				release();
			}
			equal((await first).status, 200);
			equal((await second).status, 200);

			const again = renderPdfViaGotenberg("slots", "user-a", pdfInput());
			while (releases.length < 1) {
				await new Promise((resolve) => setImmediate(resolve));
			}
			releases.shift()!();
			equal((await again).status, 200);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	test("fails a render whose assets exceed the size limit", async () => {
		const { RenderAssetsTooLargeError } = await import("./gotenberg.ts");
		await storage.saveProjectFile("too-large", "big.png", new Uint8Array([1]));
		await truncate(join(tempDir, "presentations", "too-large", "big.png"), 257 * 1024 * 1024);

		const originalFetch = globalThis.fetch;
		let fetched = false;
		globalThis.fetch = () => {
			fetched = true;
			return Promise.resolve(new Response("ok", { status: 200 }));
		};
		try {
			await rejects(
				renderPdfViaGotenberg(
					"too-large",
					"user-1",
					pdfInput({ assets: new Map([["big.png", "asset0.png"]]) }),
				),
				RenderAssetsTooLargeError,
			);
			equal((await renderPdfViaGotenberg("too-large", "user-1", pdfInput())).status, 200);
		} finally {
			globalThis.fetch = originalFetch;
		}
		ok(fetched);
	});

	test("counts the bytes read when an asset grows after its size check", async () => {
		const { RenderAssetsTooLargeError } = await import("./gotenberg.ts");
		await storage.saveProjectFile("grown", "small.png", new Uint8Array([1]));
		const path = join(tempDir, "presentations", "grown", "small.png");

		// Storage reads through `fs/promises.readFile`, so this grows the file after the size check.
		const fsPromises = createRequire(import.meta.url)("node:fs/promises") as {
			readFile: (...args: unknown[]) => Promise<Buffer>;
		};
		const originalReadFile = fsPromises.readFile;
		fsPromises.readFile = async (...args) => {
			if (args[0] === path) {
				await truncate(path, 257 * 1024 * 1024);
			}
			return originalReadFile(...args);
		};
		syncBuiltinESMExports();

		const originalFetch = globalThis.fetch;
		let fetched = false;
		globalThis.fetch = () => {
			fetched = true;
			return Promise.resolve(new Response("ok", { status: 200 }));
		};
		try {
			await rejects(
				renderPdfViaGotenberg(
					"grown",
					"user-1",
					pdfInput({ assets: new Map([["small.png", "asset0.png"]]) }),
				),
				RenderAssetsTooLargeError,
			);
		} finally {
			fsPromises.readFile = originalReadFile;
			syncBuiltinESMExports();
			globalThis.fetch = originalFetch;
		}
		ok(!fetched);
	});
});
