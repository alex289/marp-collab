import { describe, test } from "node:test";
import { equal } from "node:assert/strict";
import { DEFAULT_GIT_COMMIT_MESSAGE, defaultGitCommitMessage } from "./git-tasks.ts";

describe("defaultGitCommitMessage", () => {
	test("includes the presentation name", () => {
		equal(defaultGitCommitMessage("Quarterly Review"), "Sync project files: Quarterly Review");
		equal(defaultGitCommitMessage("  Einführung 🚀  "), "Sync project files: Einführung 🚀");
	});

	test("falls back when the presentation name is missing or empty after sanitization", () => {
		equal(defaultGitCommitMessage(), DEFAULT_GIT_COMMIT_MESSAGE);
		equal(defaultGitCommitMessage(""), DEFAULT_GIT_COMMIT_MESSAGE);
		equal(defaultGitCommitMessage("   \t\r\n  "), DEFAULT_GIT_COMMIT_MESSAGE);
		equal(defaultGitCommitMessage("\u202e\u200b"), DEFAULT_GIT_COMMIT_MESSAGE);
	});

	test("normalizes control, separator, and format characters to keep a single clean line", () => {
		equal(
			defaultGitCommitMessage("Deck\n\nCo-authored-by: Evil <e@example.com>"),
			"Sync project files: Deck Co-authored-by: Evil <e@example.com>",
		);
		equal(
			defaultGitCommitMessage("Intro\tSlides\r\n2026\u2028Next\u2029Line"),
			"Sync project files: Intro Slides 2026 Next Line",
		);
		equal(
			defaultGitCommitMessage("Hide\u202etext Fix\u200ftypo Zero\u200bwidth"),
			"Sync project files: Hidetext Fixtypo Zerowidth",
		);
	});
});
