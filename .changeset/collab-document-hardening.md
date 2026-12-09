---
"marp-collab": patch
---

Harden live documents and presence.

- Document names and file paths that alias another file (`a.md/`, `dir//a.md`) are rejected or normalized, and `.yjs` state files can no longer be addressed as project files.
- Document files are written atomically and flushed under the document save lock, so concurrent saves cannot corrupt them.
- Presence data is rewritten from the session: names and avatars come from the signed-in user, colors are restricted, timestamps are clamped, and connections can no longer overwrite other clients' presence.
- Presentation windows ignore far-future timestamps, which could freeze a presentation.
- The presence document is read-only.
- Deleting a project closes its open documents.
- Files with `%` in their names can be opened again.
