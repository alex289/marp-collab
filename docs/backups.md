# Backup and restore

MarpCollab stores everything in the data directory (`./data` in the default Compose setup):

- `db.sqlite` – accounts, projects and permissions
- `presentations/` – all project files, including their collaboration history and Git repositories
- `cache/` – generated covers, which don't need a backup

Also keep a copy of your `.env` file. Stored Git credentials can only be decrypted with the same `AUTH_SECRET`.

> [!WARNING]
> Don't copy `db.sqlite` while MarpCollab is running. The database uses SQLite's WAL mode, so recent changes may only exist in `db.sqlite-wal`. Copying these files during writes can give you a corrupt or incomplete database. Use one of the options below instead.

Run the commands from the directory with your `docker-compose.yml`. The files belong to the container user (UID 1000), so you may need `sudo` to copy them.

## Option 1: Cold backup

Stop the app, copy the whole data directory and start the app again:

```sh
docker compose stop marp-collab
cp -a ./data "./data-backup-$(date +%F)"
docker compose start marp-collab
```

## Option 2: Online backup

The image includes a backup command that takes a consistent snapshot of the database while the app keeps running:

```sh
docker compose exec marp-collab node ./bin/backup.js /app/data/backups/db.sqlite
```

The snapshot appears in `./data/backups/db.sqlite` on the host. The command creates missing directories, replaces an earlier snapshot only once the new one is complete, and exits with a non-zero status if it fails.

Then back up the snapshot and the project files, but not the live `db.sqlite*` files:

```sh
backup="./marp-collab-backup-$(date +%F)"
mkdir "$backup"
cp -a ./data/backups/db.sqlite ./data/presentations "$backup/"
```

Take the snapshot first, as shown here. Project files that change while they are being copied may be captured before or after the change. Use a cold backup if the database and all project files must match exactly.

In cron jobs, add `-T` after `exec` because no terminal is available.

## Restore

1. Stop the app:

   ```sh
   docker compose stop marp-collab
   ```

2. Move the current files out of the way, including `db.sqlite-wal` and `db.sqlite-shm`. SQLite would otherwise apply the old WAL to the restored database and corrupt it.

   ```sh
   mkdir ./data-before-restore
   mv ./data/db.sqlite* ./data/presentations ./data-before-restore/
   ```

3. Copy the database and project files from your backup:

   ```sh
   cp -a /path/to/backup/db.sqlite* /path/to/backup/presentations ./data/
   ```

   The `*` matters for cold backups: if they contain a `db.sqlite-wal`, it belongs to that database and must be restored with it.

4. Start the app:

   ```sh
   docker compose start marp-collab
   ```

Delete `./data-before-restore` once you have checked that everything works. If the app can't write to the restored files, make sure they belong to UID 1000: `sudo chown -R 1000:1000 ./data`.
