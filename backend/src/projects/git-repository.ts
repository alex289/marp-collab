import fs from "node:fs";
import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import git from "isomorphic-git";

export const PROJECT_GIT_REMOTE = "origin";

export type GitAuthor = {
	name: string;
	email: string;
};

/** Pass full branch refs to isomorphic-git so it writes under refs/heads. */
export function branchRef(branch: string): string {
	return `refs/heads/${branch}`;
}

export function remoteBranchRef(branch: string): string {
	return `refs/remotes/${PROJECT_GIT_REMOTE}/${branch}`;
}

export async function configureBranchTracking(dir: string, branch: string): Promise<void> {
	await git.setConfig({ fs, dir, path: `branch.${branch}.remote`, value: PROJECT_GIT_REMOTE });
	await git.setConfig({ fs, dir, path: `branch.${branch}.merge`, value: branchRef(branch) });
}

export type RepositorySnapshot = {
	refs: Record<string, string>;
	packs: string[];
	/** Absent in markers written by older versions. */
	looseObjects?: number;
};

const SNAPSHOT_REF_FOLDERS = ["refs/heads", "refs/remotes"];

function objectDirectory(dir: string): string {
	return join(dir, ".git", "objects");
}

function packDirectory(dir: string): string {
	return join(objectDirectory(dir), "pack");
}

async function readRefs(dir: string): Promise<Record<string, string>> {
	const refs: Record<string, string> = {};
	for (const folder of SNAPSHOT_REF_FOLDERS) {
		for (const name of await git.listRefs({ fs, dir, filepath: folder })) {
			const ref = `${folder}/${name}`;
			// Stops after one step, so a symbolic ref reads as the name of the ref it points to.
			refs[ref] = await git.resolveRef({ fs, dir, ref, depth: 2 });
		}
	}
	return refs;
}

async function countLooseObjects(dir: string): Promise<number> {
	const objDir = objectDirectory(dir);
	const fanouts = (await readdir(objDir).catch(() => [] as string[])).filter((fanout) =>
		/^[0-9a-f]{2}$/.test(fanout),
	);
	const counts = await Promise.all(
		fanouts.map(async (fanout) => (await readdir(join(objDir, fanout)).catch(() => [])).length),
	);
	let count = 0;
	for (const n of counts) {
		count += n;
	}
	return count;
}

export async function snapshotRepository(dir: string): Promise<RepositorySnapshot> {
	return {
		refs: await readRefs(dir),
		packs: await readdir(packDirectory(dir)).catch(() => []),
		looseObjects: await countLooseObjects(dir),
	};
}

function sameRefs(a: Record<string, string>, b: Record<string, string>): boolean {
	const names = Object.keys(a);
	return names.length === Object.keys(b).length && names.every((name) => a[name] === b[name]);
}

/**
 * isomorphic-git only adds packs and loose objects, so a missing pack or fewer loose objects means
 * something like `git gc` moved objects the snapshot's refs need into a new pack.
 */
async function repackedSince(dir: string, snapshot: RepositorySnapshot): Promise<boolean> {
	if (snapshot.looseObjects === undefined) {
		return true;
	}
	const packs = new Set(await readdir(packDirectory(dir)).catch(() => [] as string[]));
	return (
		!snapshot.packs.every((name) => packs.has(name)) ||
		(await countLooseObjects(dir)) < snapshot.looseObjects
	);
}

/**
 * Resets branch and remote-tracking refs to the snapshot and deletes packs added since, unless the
 * repository was repacked in between: then they are kept and `repacked` is true.
 */
export async function restoreRepository(
	dir: string,
	snapshot: RepositorySnapshot,
): Promise<{ repacked: boolean }> {
	const current = await readRefs(dir);
	for (const ref of Object.keys(current)) {
		if (!(ref in snapshot.refs)) {
			await git.deleteRef({ fs, dir, ref });
			delete current[ref];
		}
	}
	for (const [ref, value] of Object.entries(snapshot.refs)) {
		if (current[ref] !== value) {
			const symbolic = !/^[0-9a-f]{40}$/.test(value);
			await git.writeRef({ fs, dir, ref, value, force: true, symbolic });
		}
	}
	if (!sameRefs(await readRefs(dir), snapshot.refs)) {
		throw new Error("Could not restore the repository's refs");
	}
	if (await repackedSince(dir, snapshot)) {
		return { repacked: true };
	}
	const kept = new Set(snapshot.packs);
	const packDir = packDirectory(dir);
	const added = (await readdir(packDir).catch(() => [] as string[])).filter(
		(name) => !kept.has(name),
	);
	// Delete indexes before their packs: a pack without an index is ignored, but an index whose
	// pack is missing breaks reading objects if this stops half way.
	const packsLast = (name: string) => (name.endsWith(".pack") ? 1 : 0);
	added.sort((a, b) => packsLast(a) - packsLast(b));
	for (const name of added) {
		await rm(join(packDir, name), { force: true });
	}
	return { repacked: false };
}
