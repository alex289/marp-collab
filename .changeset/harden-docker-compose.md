---
"marp-collab": patch
---

Harden the default `docker-compose.yml`: the `marp-collab` container is limited to 2 GiB of memory and 256 processes, and Gotenberg runs without Linux capabilities or privilege escalation. Copy the changes to your own Compose file to use them, and raise `mem_limit` if large Git syncs or exports run out of memory.
