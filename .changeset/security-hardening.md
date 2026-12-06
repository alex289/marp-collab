---
"marp-collab": patch
---

Harden the server against denial of service, cross-site requests and spoofed presence.

**Operators:**

- The server now refuses to start outside development when `AUTH_SECRET` is missing, a placeholder or shorter than 32 characters. Generate a new one with `openssl rand -base64 32`. Changing it signs everyone out.
- `MAX_BODY_SIZE_MB` now applies only to file uploads and project imports. Other requests are limited to 1 MB, and MCP requests to 4 MB.

**Users:**

- Uploads count toward the per-project limit of 5,000 files and 1 GB.
- Markdown and CSS files are limited to 10 MB.
- Collaborator search is limited to 30 queries a minute.
- PDF exports and Git syncs return "busy" when the server is at capacity.
- Links in slides open in a new tab instead of replacing the preview.
- Large project zip exports no longer hang.
