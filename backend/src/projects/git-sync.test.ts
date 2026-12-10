import { after, before, describe, test, mock } from "node:test";
import { deepEqual, doesNotMatch, equal, rejects } from "node:assert/strict";
import fs from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import git from "isomorphic-git";

describe("project Git sync", () => {
	let tempDir: string;
	let storage: typeof import("./storage.ts");
	let getProjectGitConfig: typeof import("./git-sync.ts").getProjectGitConfig;
	let gitSync: typeof import("./git-sync.ts");
	let GIT_TREE_LIMITS: typeof import("./git-tasks.ts").GIT_TREE_LIMITS;
	async function configureProjectGit(
		settings: Parameters<typeof gitSync.resolveProjectGitSettings>[0],
	) {
		const resolved = await gitSync.resolveProjectGitSettings(settings);
		const save = await gitSync.prepareProjectGitConfig(resolved);
		return save();
	}

	before(async () => {
		mock.method(git, "listServerRefs", () => Promise.resolve([]));
		tempDir = await mkdtemp(join(tmpdir(), "marp-test-git-sync-"));
		process.env.DATA_PATH = tempDir;
		process.env.AUTH_SECRET = "test-git-credential-secret";
		storage = await import("./storage.ts");
		(await import("./git-process.ts")).runGitTasksInProcess();
		gitSync = await import("./git-sync.ts");
		({ GIT_TREE_LIMITS } = await import("./git-tasks.ts"));
		getProjectGitConfig = gitSync.getProjectGitConfig;
	});

	after(async () => {
		await rm(tempDir, { recursive: true, force: true });
		delete process.env.DATA_PATH;
		delete process.env.AUTH_SECRET;
	});

	test("validates rollback markers", () => {
		const commit = "a".repeat(40);
		const snapshot = {
			refs: {
				"refs/heads/main": commit,
				"refs/remotes/origin/HEAD": "refs/remotes/origin/main",
			},
			packs: ["pack-1.idx", "pack-1.pack"],
			looseObjects: 3,
		};
		const parse = (saved: string) => gitSync.parseRollback(saved);
		deepEqual(parse(`${commit}\n`), { rollback: { commit }, damaged: false });
		deepEqual(parse(JSON.stringify({ commit, snapshot })), {
			rollback: { commit, snapshot },
			damaged: false,
		});
		deepEqual(parse(JSON.stringify({ commit, snapshot }).slice(0, 60)), {
			rollback: { commit },
			damaged: true,
		});
		for (const saved of [
			"",
			"{",
			'{"commit":"abc',
			"not a commit",
			JSON.stringify({ commit: "HEAD" }),
		]) {
			deepEqual(parse(saved), { rollback: null, damaged: true }, saved);
		}
		for (const invalid of [
			{ ...snapshot, packs: ["../objects"] },
			{ ...snapshot, packs: [".."] },
			{ ...snapshot, packs: "pack-1.pack" },
			{ ...snapshot, refs: { "refs/tags/v1": commit } },
			{ ...snapshot, refs: { "refs/heads/../../config": commit } },
			{ ...snapshot, refs: { "refs/heads/main": 1 } },
			{ ...snapshot, refs: { "refs/heads/main": "../config" } },
			{ ...snapshot, looseObjects: -1 },
			{ refs: snapshot.refs },
		]) {
			deepEqual(
				parse(JSON.stringify({ commit, snapshot: invalid })),
				{ rollback: { commit }, damaged: true },
				JSON.stringify(invalid),
			);
		}
	});

	test("reads Git configuration stored with the project", async () => {
		deepEqual(await getProjectGitConfig("git-project"), {
			configured: false,
			remoteUrl: null,
			branch: "main",
			folder: "",
			hasCredentials: false,
			username: null,
		});

		const dir = join(await storage.getProjectDirectory("git-project"), ".git", "repository");
		await git.init({ fs, dir, defaultBranch: "slides" });
		await git.addRemote({
			fs,
			dir,
			remote: "origin",
			url: "https://example.com/slides.git",
		});

		deepEqual(await getProjectGitConfig("git-project"), {
			configured: true,
			remoteUrl: "https://example.com/slides.git",
			branch: "slides",
			folder: "",
			hasCredentials: false,
			username: null,
		});
	});

	test("reads settings without creating the project's directory", async () => {
		await getProjectGitConfig("missing-project");
		await rejects(stat(join(tempDir, "presentations", "missing-project")), { code: "ENOENT" });
	});

	test("persists encrypted credentials with the project", async () => {
		await configureProjectGit({
			projectId: "credential-project",
			remoteUrl: "https://example.com/slides.git",
			branch: "main",
			credentials: { username: "git-user", token: "secret-access-token" },
		});

		deepEqual(await getProjectGitConfig("credential-project"), {
			configured: true,
			remoteUrl: "https://example.com/slides.git",
			branch: "main",
			folder: "",
			hasCredentials: true,
			username: "git-user",
		});

		const dir = join(await storage.getProjectDirectory("credential-project"), ".git", "repository");
		const encrypted = await readFile(join(dir, ".git", "marp-collab-credentials"), "utf8");
		doesNotMatch(encrypted, /secret-access-token/);
	});

	test("rejects symbolic links before contacting the remote", async () => {
		const dir = await storage.getProjectDirectory("symlink-project");
		await writeFile(join(dir, "slides.md"), "# Slides");
		await symlink("slides.md", join(dir, "linked.md"));
		await configureProjectGit({
			projectId: "symlink-project",
			remoteUrl: "https://example.com/repo.git",
			branch: "main",
			credentials: {},
		});
		const repository = join(dir, ".git", "repository");
		await git.setConfig({
			fs,
			dir: repository,
			path: "branch.main.merge",
			value: "refs/heads/main= refs/heads/main",
		});

		await rejects(
			() =>
				gitSync.pushProjectToGit({
					projectId: "symlink-project",
					author: { name: "Test User", email: "test@example.com" },
				}),
			/Symbolic links are not supported/,
		);
		equal(
			await git.getConfig({ fs, dir: repository, path: "branch.main.merge" }),
			"refs/heads/main",
		);
	});
	test("validates credentials before persisting settings and keeps prior settings on failure", async (t) => {
		const options = {
			projectId: "validation-project",
			remoteUrl: "https://example.com/repo.git",
			branch: "main",
			credentials: { token: "valid" },
		};
		await configureProjectGit(options);
		const prior = await getProjectGitConfig(options.projectId);
		t.mock.method(git, "listServerRefs", (args: Parameters<typeof git.listServerRefs>[0]) => {
			deepEqual(args.onAuth!("https://example.com/repo.git", {}), {
				username: "git",
				password: "invalid",
			});
			return Promise.reject(new Error("401"));
		});
		await rejects(
			configureProjectGit({ ...options, credentials: { token: "invalid" } }),
			gitSync.ProjectGitRemoteError,
		);
		deepEqual(await getProjectGitConfig(options.projectId), prior);
	});

	test("pulls supported files from a folder and pushes without modifying unrelated repository files", async (t) => {
		const remote = join(tempDir, "remote");
		await mkdir(join(remote, "slides"), { recursive: true });
		await writeFile(join(remote, "slides", "deck.md"), "# Remote slides");
		await writeFile(join(remote, "slides", "code.ts"), "private code");
		await writeFile(join(remote, "outside.md"), "outside folder");
		await writeFile(join(remote, "slides", "deck.md.yjs"), "remote state");
		const run = (dir: string, ...args: string[]) =>
			execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" }).trim();
		run(remote, "init", "-b", "main");
		run(remote, "add", ".");
		run(
			remote,
			"-c",
			"user.name=Test",
			"-c",
			"user.email=test@example.com",
			"commit",
			"-m",
			"Remote",
		);
		t.mock.method(git, "listServerRefs", () =>
			Promise.resolve([{ ref: "refs/heads/main", oid: run(remote, "rev-parse", "HEAD") }]),
		);
		t.mock.method(git, "fetch", ({ dir }: { dir: string }) => {
			run(dir, "fetch", remote, "main:refs/remotes/origin/main");
			return Promise.resolve();
		});
		t.mock.method(git, "push", ({ dir }: { dir: string }) => {
			run(remote, "config", "receive.denyCurrentBranch", "ignore");
			run(dir, "push", remote, "main");
			return Promise.resolve();
		});
		const projectId = "folder-project";
		const dir = await storage.getProjectDirectory(projectId);
		const author = { name: "Test", email: "test@example.com" };
		await configureProjectGit({
			projectId,
			remoteUrl: "https://example.com/repo.git",
			branch: "main",
			folder: "slides",
			credentials: {},
		});
		equal((await gitSync.pullProjectFromGit({ projectId, author })).pulled, true);
		equal(await readFile(join(dir, "deck.md"), "utf8"), "# Remote slides");
		deepEqual(
			(await storage.getDeckFiles(projectId)).map((file) => file.id),
			["deck.md"],
		);
		await writeFile(join(dir, "deck.md"), "# Local edits");
		await writeFile(join(dir, "deck.md.yjs"), "local state");
		await gitSync.pushProjectToGit({ projectId, author });
		equal(run(remote, "show", "HEAD:slides/deck.md"), "# Local edits");
		equal(run(remote, "show", "HEAD:slides/code.ts"), "private code");
		equal(run(remote, "show", "HEAD:outside.md"), "outside folder");
		equal(run(remote, "show", "HEAD:slides/deck.md.yjs"), "remote state");
		await rm(join(dir, "deck.md"));
		await gitSync.pushProjectToGit({ projectId, author });
		equal(run(remote, "ls-tree", "HEAD", "slides/deck.md"), "");
	});

	describe("with a branch other than main", () => {
		const author = { name: "Test", email: "test@example.com" };
		const run = (dir: string, ...args: string[]) =>
			execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" }).trim();
		let remote: string;

		before(async () => {
			remote = join(tempDir, "slides-remote");
			await mkdir(remote, { recursive: true });
			run(remote, "init", "-b", "slides");
			run(remote, "config", "receive.denyCurrentBranch", "ignore");
			await writeFile(join(remote, "deck.md"), "# Remote slides\n");
			run(remote, "add", ".");
			run(remote, "-c", "user.name=T", "-c", "user.email=t@e", "commit", "-m", "Remote");
		});

		function mockRemote(t: { mock: typeof mock }) {
			t.mock.method(git, "listServerRefs", () =>
				Promise.resolve([{ ref: "refs/heads/slides", oid: run(remote, "rev-parse", "slides") }]),
			);
			t.mock.method(git, "fetch", ({ dir }: { dir: string }) => {
				run(dir, "fetch", remote, "+slides:refs/remotes/origin/slides");
				return Promise.resolve();
			});
			t.mock.method(
				git,
				"push",
				({ dir, ref, remoteRef }: { dir: string; ref: string; remoteRef: string }) => {
					run(dir, "push", remote, `${ref}:${remoteRef}`);
					return Promise.resolve();
				},
			);
		}

		test("keeps the configured branch and pushes deletions", async (t) => {
			mockRemote(t);
			const projectId = "slides-branch-project";
			const dir = await storage.getProjectDirectory(projectId);
			const repository = join(dir, ".git", "repository");
			await configureProjectGit({
				projectId,
				remoteUrl: "https://example.com/repo.git",
				branch: "slides",
				credentials: {},
			});

			await gitSync.pullProjectFromGit({ projectId, author });
			equal((await getProjectGitConfig(projectId)).branch, "slides");
			equal(await git.currentBranch({ fs, dir: repository, fullname: true }), "refs/heads/slides");

			await writeFile(join(dir, "notes.md"), "Notes\n");
			await gitSync.pushProjectToGit({ projectId, author });
			equal(run(remote, "show", "slides:notes.md"), "Notes");

			await rm(join(dir, "notes.md"));
			await gitSync.pushProjectToGit({ projectId, author });
			equal(run(remote, "ls-tree", "slides", "notes.md"), "");
			equal(run(remote, "branch", "--list", "main"), "");

			const commits = run(remote, "rev-list", "--count", "slides");
			deepEqual(await gitSync.pushProjectToGit({ projectId, author }), {
				commit: run(remote, "rev-parse", "slides"),
				committed: false,
				pushed: false,
			});
			equal(run(remote, "rev-list", "--count", "slides"), commits);
		});

		async function pulledProject(t: { mock: typeof mock }, projectId: string) {
			mockRemote(t);
			const dir = await storage.getProjectDirectory(projectId);
			const repository = join(dir, ".git", "repository");
			await configureProjectGit({
				projectId,
				remoteUrl: "https://example.com/repo.git",
				branch: "slides",
				credentials: {},
			});
			await gitSync.pullProjectFromGit({ projectId, author });
			return { dir, repository };
		}

		/** Repeat one object across many paths so the checkout is large even when the pack is small. */
		async function pullJunk(
			t: { mock: typeof mock },
			projectId: string,
			content: Buffer,
			names: string[],
			error: RegExp,
		) {
			const { repository } = await pulledProject(t, projectId);
			const before = await git.resolveRef({ fs, dir: repository, ref: "refs/heads/slides" });
			const blob = execFileSync("git", ["-C", remote, "hash-object", "-w", "--stdin"], {
				input: content,
				encoding: "utf8",
			}).trim();
			const junk = execFileSync("git", ["-C", remote, "mktree"], {
				input: names.map((name) => `100644 blob ${blob}\t${name}\n`).join(""),
				encoding: "utf8",
			}).trim();
			const tree = execFileSync("git", ["-C", remote, "mktree"], {
				input: `${run(remote, "ls-tree", "slides")}\n040000 tree ${junk}\tjunk\n`,
				encoding: "utf8",
			}).trim();
			const commit = ["-c", "user.name=T", "-c", "user.email=t@e", "commit-tree", tree];
			const previous = run(remote, "rev-parse", "slides");
			run(
				remote,
				"update-ref",
				"refs/heads/slides",
				run(remote, ...commit, "-p", previous, "-m", "Junk"),
			);
			try {
				await rejects(
					gitSync.pullProjectFromGit({ projectId, author }),
					(rejection) =>
						rejection instanceof gitSync.ProjectGitContentError &&
						error.test(rejection.message) &&
						rejection.message.length < 2000,
				);
				equal(await git.resolveRef({ fs, dir: repository, ref: "refs/heads/slides" }), before);
				await rejects(stat(join(repository, "junk")), { code: "ENOENT" });
			} finally {
				run(remote, "update-ref", "refs/heads/slides", previous);
			}
		}

		const names = (count: number) => Array.from({ length: count }, (_, index) => `f${index}.bin`);

		function limitTree(
			t: { after: (fn: () => void) => void },
			limits: Partial<typeof GIT_TREE_LIMITS>,
		) {
			const saved = { ...GIT_TREE_LIMITS };
			Object.assign(GIT_TREE_LIMITS, limits);
			t.after(() => Object.assign(GIT_TREE_LIMITS, saved));
		}

		test("rejects remote trees that list a file at more paths than can be checked out", async (t) => {
			limitTree(t, { entries: 100 });
			await pullJunk(t, "slides-fanout-count", Buffer.from("x"), names(100), /at most/);
		});

		test("rejects remote trees whose files together exceed the size limit on disk", async (t) => {
			// 130 copies of 8 MB exceed 1 GB, though the blob compresses to a few kilobytes.
			await pullJunk(
				t,
				"slides-fanout-size",
				Buffer.alloc(8 * 1024 * 1024),
				names(130),
				/exceeds the size limit/,
			);
		});

		test("rejects paths too long to check out, without quoting them", async (t) => {
			await pullJunk(
				t,
				"slides-long-name",
				Buffer.from("x"),
				[`${"x".repeat(5000)}.bin`],
				/too long/,
			);
		});

		test("checks the merged tree too, since it keeps the project's files", async (t) => {
			const projectId = "slides-merged-limit";
			const { dir } = await pulledProject(t, projectId);
			for (const name of names(40)) {
				await writeFile(join(dir, `${name}.md`), "slide\n");
			}
			// The remote's tree fits, but together with the project's 40 files the merge does not.
			limitTree(t, { entries: 60 });
			await pullJunk(t, projectId, Buffer.from("x"), names(40), /at most/);
		});

		test("finishes an interrupted rollback before committing again", async (t) => {
			const projectId = "slides-interrupted-rollback";
			const { repository } = await pulledProject(t, projectId);
			await writeFile(join(remote, "code.ts"), "private code\n");
			run(remote, "add", ".");
			run(remote, "-c", "user.name=T", "-c", "user.email=t@e", "commit", "-m", "Code");
			await gitSync.pullProjectFromGit({ projectId, author });
			const commit = await git.resolveRef({ fs, dir: repository, ref: "refs/heads/slides" });

			for (const sync of [gitSync.pullProjectFromGit, gitSync.pushProjectToGit]) {
				// A rollback that was stopped after clearing the working tree, before checking out again.
				await writeFile(join(repository, ".git", "marp-collab-reset"), commit);
				await rm(join(repository, "code.ts"));
				await rm(join(repository, ".git", "index"));
				await sync({ projectId, author });
				const head = await git.resolveRef({ fs, dir: repository, ref: "refs/heads/slides" });
				const { blob } = await git.readBlob({
					fs,
					dir: repository,
					oid: head,
					filepath: "code.ts",
				});
				equal(Buffer.from(blob).toString(), "private code\n");
				await rejects(stat(join(repository, ".git", "marp-collab-reset")), { code: "ENOENT" });
			}
			equal(run(remote, "show", "slides:code.ts"), "private code");
		});

		test("recovers from a rollback marker that was cut short", async (t) => {
			const projectId = "slides-cut-marker";
			const { dir, repository } = await pulledProject(t, projectId);
			const marker = join(repository, ".git", "marp-collab-reset");
			const head = () => git.resolveRef({ fs, dir: repository, ref: "refs/heads/slides" });

			// Nothing to recover: the sync goes ahead without the marker.
			await writeFile(marker, '{"comm');
			await writeFile(join(dir, "after-cut.md"), "After\n");
			await gitSync.pushProjectToGit({ projectId, author });
			await rejects(readFile(marker), { code: "ENOENT" });
			equal(run(remote, "show", "slides:after-cut.md"), "After");

			// The commit survived, so the rollback finishes without the snapshot.
			const commit = await head();
			await writeFile(marker, `{"commit":"${commit}","snapshot":{"refs":{"refs/hea`);
			await rm(join(repository, "after-cut.md"));
			await rm(join(repository, ".git", "index"));
			await gitSync.pullProjectFromGit({ projectId, author });
			await rejects(readFile(marker), { code: "ENOENT" });
			await rejects(stat(`${marker}.tmp`), { code: "ENOENT" });
			equal(await head(), commit);
			await stat(join(repository, "after-cut.md"));
		});

		test("resets the branch but keeps packs when the marker's snapshot is invalid", async (t) => {
			const projectId = "slides-invalid-snapshot";
			const { repository } = await pulledProject(t, projectId);
			const marker = join(repository, ".git", "marp-collab-reset");
			const packDir = join(repository, ".git", "objects", "pack");
			const commit = await git.resolveRef({ fs, dir: repository, ref: "refs/heads/slides" });
			const tracking = () =>
				git.resolveRef({ fs, dir: repository, ref: "refs/remotes/origin/slides" });
			const trackingBefore = await tracking();
			await mkdir(packDir, { recursive: true });
			const kept = join(packDir, "kept.keep");
			await writeFile(kept, "");
			await writeFile(
				marker,
				JSON.stringify({ commit, snapshot: { refs: {}, packs: ["../../config"] } }),
			);
			await gitSync.pushProjectToGit({ projectId, author });
			await rejects(stat(marker), { code: "ENOENT" });
			await stat(kept);
			await stat(join(repository, ".git", "config"));
			// The snapshot's (empty) refs were not applied.
			equal(await tracking(), trackingBefore);
		});

		test("marks the repository for rollback until pulled files are in the project", async (t) => {
			const projectId = "slides-rollback-marker";
			const { repository } = await pulledProject(t, projectId);
			const marker = join(repository, ".git", "marp-collab-reset");
			let markedWhilePulling = false;
			t.mock.method(git, "fetch", async ({ dir }: { dir: string }) => {
				markedWhilePulling = (await stat(marker).catch(() => null)) !== null;
				run(dir, "fetch", remote, "+slides:refs/remotes/origin/slides");
			});
			await gitSync.pullProjectFromGit({ projectId, author });
			equal(markedWhilePulling, true);
			await rejects(stat(marker), { code: "ENOENT" });
		});

		test("rejects submodules", async (t) => {
			const { repository } = await pulledProject(t, "slides-submodule");
			const before = await git.resolveRef({ fs, dir: repository, ref: "refs/heads/slides" });
			const tree = execFileSync("git", ["-C", remote, "mktree"], {
				input: `${run(remote, "ls-tree", "slides")}\n160000 commit ${before}\tmodule\n`,
				encoding: "utf8",
			}).trim();
			const previous = run(remote, "rev-parse", "slides");
			const commit = ["-c", "user.name=T", "-c", "user.email=t@e", "commit-tree", tree];
			run(
				remote,
				"update-ref",
				"refs/heads/slides",
				run(remote, ...commit, "-p", previous, "-m", "Module"),
			);
			try {
				await rejects(
					gitSync.pullProjectFromGit({ projectId: "slides-submodule", author }),
					/submodules/,
				);
				equal(await git.resolveRef({ fs, dir: repository, ref: "refs/heads/slides" }), before);
			} finally {
				run(remote, "update-ref", "refs/heads/slides", previous);
			}
		});

		test("commits project files the remote's .gitignore matches", async (t) => {
			const { dir } = await pulledProject(t, "slides-ignored");
			await writeFile(join(remote, ".gitignore"), "*.md\n");
			run(remote, "add", ".gitignore");
			run(remote, "-c", "user.name=T", "-c", "user.email=t@e", "commit", "-m", "Ignore");
			try {
				await gitSync.pullProjectFromGit({ projectId: "slides-ignored", author });
				await writeFile(join(dir, "ignored.md"), "Ignored\n");
				await gitSync.pushProjectToGit({ projectId: "slides-ignored", author });
				equal(run(remote, "show", "slides:ignored.md"), "Ignored");
			} finally {
				run(remote, "rm", "-q", "--cached", ".gitignore");
				await rm(join(remote, ".gitignore"));
				run(remote, "-c", "user.name=T", "-c", "user.email=t@e", "commit", "-q", "-m", "Unignore");
			}
		});

		test("rolls the branch back when applying a pull fails", async (t) => {
			mockRemote(t);
			const projectId = "slides-rollback-project";
			const dir = await storage.getProjectDirectory(projectId);
			const repository = join(dir, ".git", "repository");
			await configureProjectGit({
				projectId,
				remoteUrl: "https://example.com/repo.git",
				branch: "slides",
				credentials: {},
			});
			await gitSync.pullProjectFromGit({ projectId, author });

			await writeFile(join(remote, "agenda.md"), "Agenda\n");
			run(remote, "add", ".");
			run(remote, "-c", "user.name=T", "-c", "user.email=t@e", "commit", "-m", "Agenda");
			// A folder in the project's way makes copying the pulled file fail after the merge.
			await mkdir(join(dir, "agenda.md"));
			await writeFile(join(dir, "agenda.md", "code.ts"), "unsupported");
			const before = await git.resolveRef({ fs, dir: repository, ref: "refs/heads/slides" });

			await rejects(gitSync.pullProjectFromGit({ projectId, author }));
			equal(await git.resolveRef({ fs, dir: repository, ref: "refs/heads/slides" }), before);

			await rm(join(dir, "agenda.md"), { recursive: true });
			equal((await gitSync.pullProjectFromGit({ projectId, author })).pulled, true);
			equal(await readFile(join(dir, "agenda.md"), "utf8"), "Agenda\n");
		});

		test("removes what a refused pull fetched", async (t) => {
			const projectId = "slides-refused-fetch";
			const { dir, repository } = await pulledProject(t, projectId);
			// Keep what is fetched as a pack, as a fetch from a real remote does.
			t.mock.method(git, "fetch", ({ dir }: { dir: string }) => {
				run(
					dir,
					"-c",
					"fetch.unpackLimit=1",
					"fetch",
					remote,
					"+slides:refs/remotes/origin/slides",
				);
				return Promise.resolve();
			});
			const packDir = join(repository, ".git", "objects", "pack");
			const packs = async () =>
				(await readdir(packDir).catch(() => [])).sort((a, b) => a.localeCompare(b));
			const refs = () => run(repository, "for-each-ref", "--format=%(refname) %(objectname)");
			const packsBefore = await packs();
			const refsBefore = refs();

			const blob = execFileSync("git", ["-C", remote, "hash-object", "-w", "--stdin"], {
				input: "Refused\n",
				encoding: "utf8",
			}).trim();
			const tree = execFileSync("git", ["-C", remote, "mktree"], {
				input: `${run(remote, "ls-tree", "slides")}\n100644 blob ${blob}\trefused.md\n`,
				encoding: "utf8",
			}).trim();
			const previous = run(remote, "rev-parse", "slides");
			const commit = ["-c", "user.name=T", "-c", "user.email=t@e", "commit-tree", tree];
			run(
				remote,
				"update-ref",
				"refs/heads/slides",
				run(remote, ...commit, "-p", previous, "-m", "Refused"),
			);
			// Something in the way makes applying the pull fail after the fetch, as the quota would.
			await mkdir(join(dir, "refused.md"));
			await writeFile(join(dir, "refused.md", "code.ts"), "unsupported");
			try {
				await rejects(gitSync.pullProjectFromGit({ projectId, author }));
				deepEqual(await packs(), packsBefore);
				equal(refs(), refsBefore);
				// Everything the refs need is still there. The reflog is the test's own Git fetch's.
				run(repository, "fsck", "--connectivity-only", "--no-reflogs");

				await rm(join(dir, "refused.md"), { recursive: true });
				equal((await gitSync.pullProjectFromGit({ projectId, author })).pulled, true);
				equal(await readFile(join(dir, "refused.md"), "utf8"), "Refused\n");
			} finally {
				run(remote, "update-ref", "refs/heads/slides", previous);
			}
		});
	});
});
