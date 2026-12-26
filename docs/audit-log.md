# Security audit log

The server log includes security-relevant events: sign-ups, sessions, failed or rate-limited authentication, MCP consent and rejected MCP tokens, project creation, import and deletion, collaborator and Git connection changes, role changes, user deletions and ownership transfers by administrators, and collaboration connections closed after repeated access denials. Each entry has `audit: true`, an `event` name such as `project.collaborator.added`, an `outcome`, and, where known, the acting user, the target, and the client IP. It never contains tokens, passwords, or cookies.

Successful events are logged at `info`; failures, denials, and revocations at `warn`. Setting `LOG_LEVEL` to `warn` therefore hides part of the audit log. Rate-limited requests and rejected MCP requests that a client repeats are logged at most once per minute.
