---
"marp-collab": patch
---

Keep MCP clients signed in across access-token expirations by advertising `offline_access` in the `WWW-Authenticate` challenge (including write step-up challenges), migrating existing MCP OAuth clients to allow `offline_access`, and keeping a 30-second refresh-token rotation replay window so retried or concurrent refreshes do not revoke the connection. Existing MCP connections need one more sign-in after upgrading to receive a refresh token; connections granted `offline_access` remain signed in even after signing out of the MarpCollab web app until they expire or are revoked.
