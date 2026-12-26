import Database from "better-sqlite3";
import { deepStrictEqual, match, rejects, strictEqual } from "node:assert";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import {
	copyFile,
	link,
	mkdir,
	mkdtemp,
	readdir,
	readFile,
	realpath,
	rm,
	stat,
	symlink,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { backupDatabase } from "./backup.ts";

const ROW_COUNT = 5000;

describe("database backup", () => {
	let root: string;
	let dataDir: string;
	let source: string;
	let live: Database.Database;

	beforeEach(async () => {
		root = await realpath(await mkdtemp(join(tmpdir(), "marp-backup-")));
		dataDir = join(root, "data");
		source = join(dataDir, "db.sqlite");
		await mkdir(dataDir);
		live = new Database(source);
		live.pragma("journal_mode = WAL");
		live.pragma("wal_autocheckpoint = 0");
		live.exec("CREATE TABLE items (id INTEGER PRIMARY KEY, value TEXT NOT NULL)");
		live.pragma("wal_checkpoint(TRUNCATE)");
		const insert = live.prepare("INSERT INTO items (value) VALUES (?)");
		live.transaction(() => {
			for (let i = 0; i < ROW_COUNT; i++) {
				insert.run(`value-${i}`.padEnd(200, "x"));
			}
		})();
	});

	afterEach(async () => {
		live.close();
		await rm(root, { recursive: true, force: true });
	});

	function countRows(path: string): number {
		const db = new Database(path, { fileMustExist: true });
		try {
			strictEqual(db.pragma("integrity_check", { simple: true }), "ok");
			return db.prepare("SELECT count(*) FROM items").pluck().get() as number;
		} finally {
			db.close();
		}
	}

	function runCli(...args: string[]) {
		return spawnSync(process.execPath, [join(import.meta.dirname, "backup.ts"), ...args], {
			encoding: "utf8",
			env: { ...process.env, DATA_PATH: dataDir },
		});
	}

	test("includes uncheckpointed WAL writes in a standalone snapshot", async () => {
		strictEqual((await stat(`${source}-wal`)).size > 0, true);
		const naiveCopy = join(root, "naive.sqlite");
		await copyFile(source, naiveCopy);
		strictEqual(countRows(naiveCopy), 0);

		const snapshot = await backupDatabase(source, join(root, "snapshot.sqlite"));
		live.close();
		await rm(dataDir, { recursive: true });

		deepStrictEqual(
			(await readdir(root)).filter((name) => name.startsWith("snapshot")),
			["snapshot.sqlite"],
		);
		strictEqual(countRows(snapshot), ROW_COUNT);
	});

	test("completes with a consistent snapshot while another connection keeps writing", async () => {
		let writes = 0;
		const insert = live.prepare("INSERT INTO items (value) VALUES ('concurrent')");
		const writer = setInterval(() => {
			insert.run();
			writes++;
		}, 0);
		try {
			const snapshot = await backupDatabase(source, join(root, "snapshot.sqlite"));
			const rows = countRows(snapshot);
			strictEqual(rows >= ROW_COUNT && rows <= ROW_COUNT + writes, true);
		} finally {
			clearInterval(writer);
		}
		insert.run();
	});

	test("creates parent directories and replaces an earlier snapshot", async () => {
		const destination = join(dataDir, "backups", "nightly", "db.sqlite");
		await backupDatabase(source, destination);
		live.exec("INSERT INTO items (value) VALUES ('later')");
		await backupDatabase(source, destination);

		deepStrictEqual(await readdir(join(dataDir, "backups", "nightly")), ["db.sqlite"]);
		strictEqual(countRows(destination), ROW_COUNT + 1);
	});

	test("refuses every path that refers to the live database", async () => {
		await symlink(dataDir, join(root, "data-link"));
		await symlink(source, join(root, "symlink.sqlite"));
		await link(source, join(root, "hardlink.sqlite"));

		for (const destination of [
			source,
			join(dataDir, "missing", "..", "db.sqlite"),
			join(root, "data-link", "db.sqlite"),
			join(root, "symlink.sqlite"),
			join(root, "hardlink.sqlite"),
			`${source}-wal`,
			`${source}-shm`,
			`${source}-journal`,
		]) {
			await rejects(backupDatabase(source, destination), /Refusing to overwrite the live database/);
		}
		strictEqual(countRows(source), ROW_COUNT);
	});

	test("refuses to replace a database that has a WAL next to it", async () => {
		const destination = join(root, "other.sqlite");
		await writeFile(destination, "other");
		await writeFile(`${destination}-wal`, "wal");

		await rejects(backupDatabase(source, destination), /may be a database in use/);
		strictEqual(await readFile(destination, "utf8"), "other");
	});

	test("removes temporary files when the snapshot cannot be moved into place", async () => {
		const backups = join(root, "backups");
		await mkdir(join(backups, "db.sqlite"), { recursive: true });

		await rejects(backupDatabase(source, join(backups, "db.sqlite")));
		deepStrictEqual(await readdir(backups), ["db.sqlite"]);
	});

	test("removes temporary files and keeps the earlier snapshot when copying fails", async () => {
		const corrupt = join(root, "corrupt.sqlite");
		await writeFile(corrupt, "not a database".repeat(1000));
		const backups = join(root, "backups");
		await mkdir(backups);
		await writeFile(join(backups, "db.sqlite"), "earlier");

		await rejects(backupDatabase(corrupt, join(backups, "db.sqlite")));
		deepStrictEqual(await readdir(backups), ["db.sqlite"]);
		strictEqual(await readFile(join(backups, "db.sqlite"), "utf8"), "earlier");
	});

	test("does not create a missing source database", async () => {
		const missing = join(root, "missing.sqlite");
		await rejects(backupDatabase(missing, join(root, "snapshot.sqlite")), { code: "ENOENT" });
		strictEqual(existsSync(missing), false);
		strictEqual(existsSync(join(root, "snapshot.sqlite")), false);
	});

	test("command backs up the database in DATA_PATH", () => {
		const destination = join(root, "cli", "db.sqlite");
		const result = runCli(destination);

		strictEqual(result.status, 0, result.stderr);
		match(result.stdout, /Database backed up to/);
		strictEqual(countRows(destination), ROW_COUNT);
	});

	test("command reports usage and backup errors with a non-zero exit code", () => {
		const usage = runCli();
		strictEqual(usage.status, 2);
		match(usage.stderr, /Usage:/);

		const refused = runCli(source);
		strictEqual(refused.status, 1);
		match(refused.stderr, /Refusing to overwrite the live database/);
	});
});
