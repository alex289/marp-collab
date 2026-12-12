---
"marp-collab": patch
---

Bound request sizes, storage and Git operations.

**Operators:**

- `MAX_BODY_SIZE_MB` now applies only to file uploads and project imports. Other requests are limited to 1 MB, and MCP requests to 4 MB. WebSocket messages are capped at 16 MiB.
- The new `MAX_USER_STORAGE_MB` (default 5120) limits each user's storage across the projects they own. Saved collaboration state (`.yjs` files) counts toward it.
- File uploads and project imports must be sent with a `Content-Length` header; chunked requests get 411. Browsers already do this. A reverse proxy that re-chunks request bodies needs request buffering turned on.

**Users:**

- Uploads, imports and new files and folders count toward the per-project limit of 5,000 entries and 1 GB, and toward the owner's storage quota.
- Markdown and CSS files are limited to 10 MB.
- Once a project or its owner is at the storage limit, edits that add text (search and replace, MCP edits) and Git pulls that add data are refused. Deleting text still works.
- Zip imports stream to disk and reject extreme compression ratios. Only one import runs at a time per user, two overall.
- Git operations are limited to 3 at a time, 2 per user. Oversized pulls are cleaned up instead of filling the disk.
- Imports and Git syncs return "busy" when the server is at capacity.
- Replace all no longer builds a preview for every match.
