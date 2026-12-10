---
"marp-collab": patch
---

Harden slide rendering and exports.

- Theme CSS and `@import`/`@include` parsing no longer backtracks catastrophically on crafted input.
- The slide frame only hands its message port to our own frame (nonce handshake), and links in slides open in a new tab instead of replacing the preview.
- Marp render errors are escaped before they are shown in the preview.
- Gotenberg renders are bounded: 2 at a time, one per user, 256 MiB of assets, a 120 s render timeout and a 15 minute download limit. PDF exports and visual previews return "busy" when the server or the user is at capacity, and the PDF export shows that reason. Decks whose assets exceed the limit fail with a clear error instead of rendering without them.
- Rendered math is limited to the markup MathJax and KaTeX produce (anything else shows the TeX source instead), links in math only keep http(s), mailto and in-page targets, and http(s) math links open like other slide links.
- The development Gotenberg service denies private IPs, as in production.
- Large project zip exports no longer hang.
- `shadcn` moved to devDependencies; it is a build-time tool.
