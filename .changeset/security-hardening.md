---
"marp-collab": patch
---

Harden the server against denial of service, cross-site requests and spoofed presence.

**Operators:**

- The server now refuses to start outside development when `AUTH_SECRET` is missing, a placeholder or shorter than 32 characters. Generate a new one with `openssl rand -base64 32`. Changing it has three effects:
  - Everyone is signed out.
  - MCP clients must reconnect. Before restarting, delete the old signing keys with `sqlite3 data/db.sqlite 'delete from jwks;'`.
  - Project owners must re-enter their Git access tokens.
- `MAX_BODY_SIZE_MB` now applies only to file uploads and project imports. Other requests are limited to 1 MB, and MCP requests to 4 MB.
- The new `MAX_USER_STORAGE_MB` (default 5120) limits each user's storage across the projects they own. Saved collaboration state (`.yjs` files) counts toward it.
- File uploads and project imports must be sent with a `Content-Length` header; chunked requests get 411. Browsers already do this. A reverse proxy that re-chunks request bodies needs request buffering turned on.

**Users:**

- Uploads, imports and new files and folders count toward the per-project limit of 5,000 entries and 1 GB, and toward the owner's storage quota.
- Markdown and CSS files are limited to 10 MB.
- Once a project or its owner is at the storage limit, edits that add text (live editing, search and replace, MCP edits) and Git pulls that add data are refused. Deleting text still works.
- Live documents accept only plain text, and very long edit histories are refused. When the server refuses an edit, the editor says why and reloads the document; the refused change is discarded.
- Only one import runs at a time per user.
- Collaborator search is limited to 30 queries a minute.
- PDF exports, imports and Git syncs return "busy" when the server is at capacity.
- Links in slides open in a new tab instead of replacing the preview.
- Large project zip exports no longer hang.
- Files with `%` in their names can be opened again.
