---
"marp-collab": minor
---

The Docker image now has a built-in health check, so `docker ps` and orchestrators show whether Marp Collab is working. `/api/v1/health` returns `503` when the database is unavailable. The bundled `docker-compose.yml` also checks Gotenberg and starts Marp Collab once it is ready.
