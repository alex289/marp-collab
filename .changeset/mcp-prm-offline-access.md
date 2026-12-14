---
"marp-collab": patch
---

Include `offline_access` in the MCP OAuth Protected Resource Metadata (`/.well-known/oauth-protected-resource` and `/.well-known/oauth-protected-resource/mcp`) `scopes_supported` list so MCP clients that read scopes from Protected Resource Metadata instead of `WWW-Authenticate` request and receive rotating refresh tokens instead of expiring after one hour.
