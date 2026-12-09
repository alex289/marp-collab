---
"marp-collab": patch
---

Tighten request authentication.

- The server now refuses to start outside development when `AUTH_SECRET` is missing, a placeholder or shorter than 32 characters. Generate a new one with `openssl rand -base64 32`. Changing it has three effects:
  - Everyone is signed out.
  - MCP clients must reconnect. Before restarting, delete the old signing keys with `sqlite3 data/db.sqlite 'delete from jwks;'`.
  - Project owners must re-enter their Git access tokens.
- Cross-origin API writes and collab WebSocket upgrades are rejected.
- Asset tokens are bound to the user they were issued to, and project access is re-checked on every use.
- Signed-in users can no longer create or manage OAuth clients through the client endpoints unless dynamic registration is enabled.
- Collab connections re-check project access once the document has loaded.
- Collaborator search is limited to 30 queries a minute.
