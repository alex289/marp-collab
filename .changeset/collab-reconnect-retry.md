---
"marp-collab": patch
---

Fix the editor reconnecting every second after a Git sync and losing the edits made meanwhile. Retries now reconnect the socket instead of detaching and reattaching the provider.
