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

/** Refs and pack files at one point in time; see restoreRepository. */
export type RepositorySnapshot = {
	refs: Record<string, string>;
	packs: string[];
};

const SNAPSHOT_REF_FOLDERS = ["refs/heads", "refs/remotes"];

function packDirectory(dir: string): string {
	return join(dir, ".git", "objects", "pack");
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

export async function snapshotRepository(dir: string): Promise<RepositorySnapshot> {
	return {
		refs: await readRefs(dir),
		packs: await readdir(packDirectory(dir)).catch(() => []),
	};
}

function sameRefs(a: Record<string, string>, b: Record<string, string>): boolean {
	const names = Object.keys(a);
	return names.length === Object.keys(b).length && names.every((name) => a[name] === b[name]);
}

/**
 * Fetches store packs that nothing collects later. Put every branch and remote-tracking ref back
 * where it was in the snapshot, then delete the packs added since. Objects reachable from those
 * refs were all stored before the snapshot, so the new packs hold nothing a ref still needs.
 */
export async function restoreRepository(dir: string, snapshot: RepositorySnapshot): Promise<void> {
	for (const ref of Object.keys(await readRefs(dir))) {
		if (!(ref in snapshot.refs)) {
			await git.deleteRef({ fs, dir, ref });
		}
	}
	const current = await readRefs(dir);
	for (const [ref, value] of Object.entries(snapshot.refs)) {
		if (current[ref] !== value) {
			const symbolic = !/^[0-9a-f]{40}$/.test(value);
			await git.writeRef({ fs, dir, ref, value, force: true, symbolic });
		}
	}
	if (!sameRefs(await readRefs(dir), snapshot.refs)) {
		throw new Error("Could not restore the repository's refs");
	}
	const kept = new Set(snapshot.packs);
	const packDir = packDirectory(dir);
	for (const name of await readdir(packDir).catch(() => [] as string[])) {
		if (!kept.has(name)) {
			await rm(join(packDir, name), { force: true });
		}
	}
}
