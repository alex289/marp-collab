---
"marp-collab": patch
---

Fix unreliable slide synchronization between the presenter view and clean screen window: sync same-device presentation windows directly via `BroadcastChannel` so slide changes, blanking, live demos, zoom, and laser pointer updates stay instant even if the WebSocket drops, keep collaboration WebSockets alive with server-side ping/pong heartbeats, fix reconnect close-message queuing and awareness clock recovery, and stop redundant zoom/laser frame reports from echoing stale presentation state.
