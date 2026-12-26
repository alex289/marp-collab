---
"marp-collab": minor
---

Add a built-in online database backup: `docker compose exec marp-collab node ./bin/backup.js /app/data/backups/db.sqlite` writes a consistent snapshot without downtime. Copying `./data` while the app is running can produce a corrupt or incomplete database backup; see the new backup and restore guide.
