---
"marp-collab": minor
---

Tighten request authentication.

**Action required:** outside development, the server now refuses to start when `AUTH_SECRET` is missing, a placeholder (including the value in `backend/.env.example`) or shorter than 32 characters. If yours is already a random value of 32 or more characters, nothing changes. Otherwise, generate a new one with `openssl rand -base64 32` and set it before upgrading. Changing `AUTH_SECRET` has these effects:

- Everyone is signed out and must sign in again.
- The signing keys for MCP access tokens can no longer be decrypted. Delete them before restarting with `sqlite3 data/db.sqlite 'delete from jwks;'`, otherwise MCP sign-in fails. MCP clients then have to reconnect.
- Stored Git access tokens can no longer be decrypted. Project owners must re-enter them in the project's Git settings.
- Image links issued before the change stop working. Clients fetch new ones on reload.

Other changes:

- Cross-origin API writes and collab WebSocket upgrades are rejected.
- Asset tokens are bound to the user they were issued to, and project access is re-checked on every use.
- Signed-in users can no longer create or manage OAuth clients through the client endpoints unless dynamic registration is enabled.
- Collab connections re-check project access once the document has loaded, and stop accepting edits as soon as access is revoked.
- Signing out or revoking a session closes that session's collab connections. Connections of expired sessions close within a minute.
- Collaborator search is limited to 30 queries a minute.
