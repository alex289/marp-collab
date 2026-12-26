import Database from "better-sqlite3";
import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { runMigrations } from "./migrations/index.ts";

const dataDir = process.env.DATA_PATH ?? resolve(process.cwd(), "data");
const dbPath = join(dataDir, "db.sqlite");

await mkdir(dataDir, { recursive: true });

const db = new Database(dbPath);
// Must come before WAL mode, which writes the database header; auto_vacuum cannot change after that.
db.pragma("auto_vacuum = incremental");
db.pragma("journal_mode = WAL");
db.pragma("synchronous = NORMAL");
db.pragma("cache_size = -12000"); // 12 MB cache
db.pragma("temp_store = MEMORY");
db.pragma("mmap_size = 67108864"); // 64 MiB memory-mapped I/O
db.pragma("foreign_keys = ON");
db.pragma("busy_timeout = 5000"); // Wait up to 5 seconds if the database is locked

// Auto-run on import so migrations are always applied before any prepared statements are created
runMigrations(db);
db.pragma("optimize");

export { db };
