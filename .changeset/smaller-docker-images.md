---
"marp-collab": patch
---

Reduce Docker image size with a minimal Wolfi Node.js runtime and a Chromium-only Gotenberg sidecar. The app container runs as UID 1000 with root-owned application files and contains no shell, package manager, or Node inspector. Update the Gotenberg image tag in existing Compose deployments to `gotenberg/gotenberg:9.4.0-chromium` to get the smaller renderer for PDF export and MCP slide previews.
