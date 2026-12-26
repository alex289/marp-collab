import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { mkdir, realpath, rename, rm, stat } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";

const SQLITE_SIDECAR_SUFFIXES = ["-wal", "-shm", "-journal"];

async function statIfExists(path: string) {
	try {
		return await stat(path);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") {
			return null;
		}
		throw error;
	}
}

async function assertSafeDestination(source: string, destination: string): Promise<void> {
	const liveFiles = ["", ...SQLITE_SIDECAR_SUFFIXES].map((suffix) => source + suffix);
	const [sourceStats, destinationStats] = await Promise.all([
		stat(source),
		statIfExists(destination),
	]);
	// Device and inode also catch symlinks, hard links and bind mounts of the live database.
	const isLiveDatabase =
		destinationStats?.ino === sourceStats.ino && destinationStats.dev === sourceStats.dev;
	if (isLiveDatabase || liveFiles.includes(destination)) {
		throw new Error(`Refusing to overwrite the live database: ${destination}`);
	}

	// SQLite would replay a leftover WAL or journal into the new snapshot and corrupt it.
	for (const suffix of SQLITE_SIDECAR_SUFFIXES) {
		if (await statIfExists(destination + suffix)) {
			throw new Error(
				`Refusing to overwrite ${destination}: ${destination + suffix} exists, so the file may be a database in use`,
			);
		}
	}
}

/** Writes a consistent snapshot of a live SQLite database and returns its absolute path. */
export async function backupDatabase(sourcePath: string, destinationPath: string): Promise<string> {
	const source = await realpath(sourcePath);
	const db = new Database(source, { readonly: true, fileMustExist: true });
	try {
		db.pragma("busy_timeout = 5000");

		const requested = resolve(destinationPath);
		await mkdir(dirname(requested), { recursive: true });
		const directory = await realpath(dirname(requested));
		const destination = join(directory, basename(requested));
		await assertSafeDestination(source, destination);

		const temporary = join(directory, `.${basename(destination)}.${randomUUID()}.tmp`);
		try {
			// A write from another process restarts a multi-step backup, so copy all pages in one step.
			await db.backup(temporary, { progress: () => 0x7fffffff });
			await rename(temporary, destination);
		} finally {
			await Promise.all(
				["", ...SQLITE_SIDECAR_SUFFIXES].map((suffix) => rm(temporary + suffix, { force: true })),
			);
		}
		return destination;
	} finally {
		db.close();
	}
}

async function main(args: string[]): Promise<void> {
	const [destination, ...extra] = args;
	if (!destination || destination.startsWith("-") || extra.length > 0) {
		process.stderr.write("Usage: node backup.js <destination>\n");
		process.exitCode = 2;
		return;
	}

	const dataDir = process.env.DATA_PATH ?? resolve(process.cwd(), "data");
	try {
		const snapshot = await backupDatabase(join(dataDir, "db.sqlite"), destination);
		process.stdout.write(`Database backed up to ${snapshot}\n`);
	} catch (error) {
		process.stderr.write(
			`Backup failed: ${error instanceof Error ? error.message : String(error)}\n`,
		);
		process.exitCode = 1;
	}
}

if (import.meta.main) {
	await main(process.argv.slice(2));
}
