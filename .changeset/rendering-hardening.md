---
"marp-collab": patch
---

Harden slide rendering and exports.

- Theme CSS and `@import`/`@include` parsing no longer backtracks catastrophically on crafted input.
- The slide frame only hands its message port to our own frame (nonce handshake), and links in slides open in a new tab instead of replacing the preview.
- Marp render errors are escaped before they are shown in the preview.
- Gotenberg renders are bounded: 2 at a time, 256 MiB of assets, a 120 s render timeout and a 15 minute download limit. PDF exports and visual previews return "busy" when the server is at capacity.
- The development Gotenberg service denies private IPs, as in production.
- Large project zip exports no longer hang.
- `shadcn` moved to devDependencies; it is a build-time tool.
