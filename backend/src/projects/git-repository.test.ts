import { after, before, describe, test } from "node:test";
import { deepEqual, equal, notDeepEqual } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { restoreRepository, snapshotRepository } from "./git-repository.ts";

describe("restoring a repository snapshot", () => {
	let tempDir: string;
	let source: string;
	let count = 0;
	// Ignores the machine's Git config and turns off housekeeping, which on some hosts repacks
	// after a fetch and would make every test look like a repack happened.
	const gitConfig = ["user.name=T", "user.email=t@e", "maintenance.auto=false", "gc.auto=0"];
	const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
	const run = (dir: string, ...args: string[]) =>
		execFileSync("git", ["-C", dir, ...gitConfig.flatMap((c) => ["-c", c]), ...args], {
			encoding: "utf8",
			env: gitEnv,
		}).trim();

	before(async () => {
		tempDir = await mkdtemp(join(tmpdir(), "marp-test-git-repository-"));
		source = join(tempDir, "source");
		await mkdir(source);
		run(source, "init", "-q", "-b", "main");
		await writeFile(join(source, "deck.md"), "# Deck\n");
		run(source, "add", ".");
		run(source, "commit", "-q", "-m", "First");
	});

	after(async () => {
		await rm(tempDir, { recursive: true, force: true });
	});

	/** A repository with a local commit and the source's main branch, optionally fetched as a pack. */
	async function repository(packed: boolean) {
		const dir = join(tempDir, `repo-${count++}`);
		await mkdir(dir);
		run(dir, "init", "-q", "-b", "main");
		if (packed) {
			run(
				dir,
				"-c",
				"fetch.unpackLimit=1",
				"fetch",
				"-q",
				source,
				"+main:refs/remotes/origin/main",
			);
		}
		await writeFile(join(dir, "local.md"), "Local\n");
		run(dir, "add", ".");
		run(dir, "commit", "-q", "-m", "Local");
		return dir;
	}

	/** Fetches a new commit from the source as a pack, as a pull would. */
	async function fetchNewCommit(dir: string) {
		await writeFile(join(source, `slide-${count++}.md`), "New\n");
		run(source, "add", ".");
		run(source, "commit", "-q", "-m", "New");
		run(dir, "-c", "fetch.unpackLimit=1", "fetch", "-q", source, "+main:refs/remotes/origin/main");
	}

	const packs = async (dir: string) =>
		(await readdir(join(dir, ".git", "objects", "pack"))).sort((a, b) => a.localeCompare(b));
	const refs = (dir: string) => run(dir, "for-each-ref", "--format=%(refname) %(objectname)");
	const fsck = (dir: string) => run(dir, "fsck", "--connectivity-only", "--no-reflogs");

	test("removes packs added since the snapshot", async () => {
		const dir = await repository(true);
		const snapshot = await snapshotRepository(dir);
		const packsBefore = await packs(dir);
		const refsBefore = refs(dir);
		await fetchNewCommit(dir);
		const packsAfter = await packs(dir);
		notDeepEqual(packsAfter, packsBefore);
		deepEqual(
			packsAfter.filter((name) => packsBefore.includes(name)),
			packsBefore,
			"the fetch must not repack the snapshot's packs",
		);

		deepEqual(await restoreRepository(dir, snapshot), { repacked: false });
		deepEqual(await packs(dir), packsBefore);
		equal(refs(dir), refsBefore);
		fsck(dir);
	});

	test("keeps new packs when the snapshot's packs were repacked", async () => {
		const dir = await repository(true);
		const snapshot = await snapshotRepository(dir);
		const refsBefore = refs(dir);
		await fetchNewCommit(dir);
		// Replaces every pack, including those the snapshot lists, with one holding all objects.
		run(dir, "repack", "-q", "-a", "-d");

		deepEqual(await restoreRepository(dir, snapshot), { repacked: true });
		equal(refs(dir), refsBefore);
		fsck(dir);
	});

	test("keeps new packs when loose objects were packed", async () => {
		// Only loose objects: no pack the snapshot lists can go missing.
		const dir = await repository(false);
		const snapshot = await snapshotRepository(dir);
		deepEqual(snapshot.packs, []);
		const refsBefore = refs(dir);
		run(dir, "repack", "-q", "-d");

		deepEqual(await restoreRepository(dir, snapshot), { repacked: true });
		equal(refs(dir), refsBefore);
		fsck(dir);
	});

	test("keeps new packs when the snapshot did not count loose objects", async () => {
		const dir = await repository(true);
		const { looseObjects: _, ...snapshot } = await snapshotRepository(dir);
		await fetchNewCommit(dir);
		const packsAfterFetch = await packs(dir);

		deepEqual(await restoreRepository(dir, snapshot), { repacked: true });
		deepEqual(await packs(dir), packsAfterFetch);
		fsck(dir);
	});
});
