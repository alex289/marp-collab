import { test } from "node:test";
import { equal, ok } from "node:assert/strict";
import {
	beginGitOperation,
	MAX_CONCURRENT_GIT_OPERATIONS,
	MAX_CONCURRENT_GIT_OPERATIONS_PER_USER,
} from "./git-operation-limit.ts";

test("limits how many Git operations run at once", () => {
	const releases = Array.from({ length: MAX_CONCURRENT_GIT_OPERATIONS }, (_, index) =>
		beginGitOperation(`user-${index}`),
	);
	ok(releases.every(Boolean));
	equal(beginGitOperation("other"), null);
	releases[0]!();
	releases[0]!();
	const next = beginGitOperation("other");
	ok(next);
	equal(beginGitOperation("another"), null);
	next();
	for (const release of releases.slice(1)) {
		release!();
	}
});

test("limits how many Git operations one user runs at once", () => {
	const releases = Array.from({ length: MAX_CONCURRENT_GIT_OPERATIONS_PER_USER }, () =>
		beginGitOperation("busy-user"),
	);
	ok(releases.every(Boolean));
	equal(beginGitOperation("busy-user"), null);
	const other = beginGitOperation("calm-user");
	ok(other);
	other();
	for (const release of releases) {
		release!();
	}
	const again = beginGitOperation("busy-user");
	ok(again);
	again();
});
