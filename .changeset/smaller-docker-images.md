---
"marp-collab": patch
---

Reduce Docker image size with a Debian-based Distroless Node.js runtime and a Chromium-only Gotenberg sidecar. Update the Gotenberg image tag in existing Compose deployments to `gotenberg/gotenberg:9.4.0-chromium` to get the smaller renderer for PDF export and MCP slide previews. Use `docker compose logs marp-collab` to diagnose the app container, which now ships without a shell.
