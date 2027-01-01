import path from "path";
import { readFileSync } from "node:fs";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { compression } from "vite-plugin-compression2";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import { VitePWA } from "vite-plugin-pwa";

const { version: appVersion } = JSON.parse(
	readFileSync(new URL("../package.json", import.meta.url), "utf8"),
) as { version: string };

export default defineConfig(({ mode }) => ({
	plugins: [
		tanstackRouter({
			target: "react",
			autoCodeSplitting: true,
		}),
		react(),
		VitePWA({
			registerType: "autoUpdate",
			devOptions: {
				enabled: true,
			},
			workbox: {
				cleanupOutdatedCaches: true,
				...(mode !== "development" && {
					globPatterns: [],
					navigateFallback: undefined,
				}),
			},
			manifest: {
				name: "Marp Collab",
				short_name: "Marp Collab",
				description: "A collaborative presentation editor powered by Marp",
				theme_color: "#2266a7",
				icons: [
					{
						src: "pwa-64x64.png",
						sizes: "64x64",
						type: "image/png",
					},
					{
						src: "pwa-192x192.png",
						sizes: "192x192",
						type: "image/png",
					},
					{
						src: "pwa-512x512.png",
						sizes: "512x512",
						type: "image/png",
					},
					{
						src: "maskable-icon-512x512.png",
						sizes: "512x512",
						type: "image/png",
						purpose: "maskable",
					},
				],
			},
		}),
		tailwindcss(),
		compression({
			algorithms: ["gzip", "brotli", "zstd"],
		}),
	],
	resolve: {
		alias: {
			"@": path.resolve(import.meta.dirname, "./src"),
		},
	},
	// The backend replaces this placeholder with a fresh nonce for each app-shell response.
	html: {
		cspNonce: "__CSP_NONCE__",
	},
	define: {
		__MARP_COLLAB_VERSION__: JSON.stringify(appVersion),
	},
	server: {
		allowedHosts: true,
		...(mode === "development" && {
			proxy: {
				"/mcp": { target: "http://localhost:8787", changeOrigin: true },
				"/.well-known": { target: "http://localhost:8787", changeOrigin: true },
				"/api": {
					target: "http://localhost:8787",
					changeOrigin: true,
					ws: true,
				},
			},
		}),
	},
	build: {
		outDir: "../dist/frontend",
		emptyOutDir: true,
		rolldownOptions: {
			output: {
				codeSplitting: {
					groups: [
						{
							name: "vendor-marp",
							// Shiki and MathJax's dynamic glyphs stay out, so they only load when a deck needs them.
							test: /\/node_modules\/(?:@marp-team(?!\/marp-core\/lib\/(?:internals\/|plugins\/)?shiki)|@mathjax(?!\/mathjax-newcm-font\/mjs\/svg\/dynamic)|katex|pele|markdown-it|postcss|css-what|domutils|htmlparser2)\//,
							priority: 30,
						},
						{
							name: "vendor-codemirror",
							test: /\/node_modules\/(?:@codemirror|@lezer|codemirror|@fsegurai\/codemirror|y-codemirror)\//,
							priority: 25,
						},
						{
							name: "vendor-collab",
							test: /\/node_modules\/(?:yjs|y-protocols|@hocuspocus|lib0)\//,
							priority: 20,
						},
						{
							name: "vendor-react",
							test: /\/node_modules\/(?:react|react-dom|scheduler|@tanstack\/react-router|@tanstack\/router-core|@tanstack\/history)\//,
							priority: 15,
						},
					],
				},
			},
		},
	},
}));
