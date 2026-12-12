---
"marp-collab": patch
---

Check live edits before applying them.

- Live documents accept only plain text. Updates that depend on changes the server does not have are refused, and the client resyncs without losing its edits.
- The text size and edit history of a live document are capped. Once a project or its owner is at the storage limit, live edits that add text are refused; deleting text still works. A document at its edit history cap accepts only deletions, and stays that way until the file is recreated.
- Each user can have at most 20 live documents open at once (an editor tab uses two).
- When the server refuses an edit, the editor says why and reloads the document; the refused change is discarded.
- The editor stays read-only until it has synced with the server, and undo and redo do nothing while it is read-only.
