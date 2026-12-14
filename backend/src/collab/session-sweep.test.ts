import { after, before, test } from "node:test";
import { equal } from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { Database } from "better-sqlite3";

let tempDir: string;
let db: Database;
let sweep: typeof import("./session-sweep.ts");
let connections: typeof import("./connections.ts");

before(async () => {
	tempDir = await mkdtemp(join(tmpdir(), "marp-test-session-sweep-"));
	process.env.DATA_PATH = tempDir;
	db = (await import("../db/db.ts")).db;
	sweep = await import("./session-sweep.ts");
	connections = await import("./connections.ts");

	const now = new Date().toISOString();
	db.prepare(
		"insert into user (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, ?, ?, ?)",
	).run("sweep-user", "Sweep", "sweep@example.com", 1, now, now);
});

after(async () => {
	db.close();
	await rm(tempDir, { recursive: true, force: true });
	delete process.env.DATA_PATH;
});

function createSession(sessionId: string, expiresInMs: number) {
	const now = new Date();
	db.prepare(
		"insert into session (id, expiresAt, token, createdAt, updatedAt, userId) values (?, ?, ?, ?, ?, ?)",
	).run(
		sessionId,
		new Date(now.getTime() + expiresInMs).toISOString(),
		`${sessionId}-token`,
		now.toISOString(),
		now.toISOString(),
		"sweep-user",
	);
}

function connect(sessionId: string) {
	const connection = {
		closeCalls: 0,
		close() {
			connection.closeCalls += 1;
		},
	};
	connections.registerProjectConnection({
		socketId: `${sessionId}-socket`,
		documentName: "project/sweep-project/deck.md",
		userId: "sweep-user",
		sessionId,
		connection,
	});
	return connection;
}

test("closes connections of expired and deleted sessions only", () => {
	createSession("sweep-active", 60 * 60_000);
	createSession("sweep-expired", -1_000);

	const active = connect("sweep-active");
	const expired = connect("sweep-expired");
	const deleted = connect("sweep-deleted");

	equal(sweep.sweepEndedSessions(), 2);
	equal(active.closeCalls, 0);
	equal(expired.closeCalls, 1);
	equal(deleted.closeCalls, 1);

	equal(sweep.sweepEndedSessions(), 0);
	connections.unregisterProjectConnection("sweep-active-socket");
});

test("does nothing without open connections", () => {
	equal(sweep.sweepEndedSessions(), 0);
});
