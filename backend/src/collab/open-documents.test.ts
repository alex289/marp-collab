import { describe, test } from "node:test";
import { equal, throws } from "node:assert/strict";
import { TOO_MANY_OPEN_DOCUMENTS_REASON } from "../../../shared/collaboration.ts";
import {
	finishDocumentOpen,
	MAX_OPEN_DOCUMENTS_PER_USER,
	reserveDocumentOpen,
	TooManyOpenDocumentsError,
} from "./open-documents.ts";

function openDocument(name: string, userIds: string[]) {
	return {
		name,
		getConnections: () => userIds.map((userId) => ({ context: { userId } })),
	};
}

const names = (prefix: string, count: number) =>
	Array.from({ length: count }, (_, index) => `project/${prefix}/file-${index}.md`);

describe("open collaborative documents per user", () => {
	test("refuses opens past the limit with a reason the client recognizes", () => {
		const open = names("connected", MAX_OPEN_DOCUMENTS_PER_USER).map((name) =>
			openDocument(name, ["other", "full"]),
		);
		throws(
			() => reserveDocumentOpen(open, "full", "project/connected/new.md"),
			(error: unknown) =>
				error instanceof TooManyOpenDocumentsError &&
				error.reason === TOO_MANY_OPEN_DOCUMENTS_REASON,
		);
		// A document the user already has open adds nothing, and other users are not affected.
		reserveDocumentOpen(open, "full", open[0]!.name);
		finishDocumentOpen("full", open[0]!.name);
		reserveDocumentOpen(open, "other-user", "project/connected/new.md");
		finishDocumentOpen("other-user", "project/connected/new.md");
	});

	test("counts opens that are still connecting", () => {
		const pending = names("pending", MAX_OPEN_DOCUMENTS_PER_USER);
		for (const name of pending) {
			reserveDocumentOpen([], "racer", name);
		}
		throws(
			() => reserveDocumentOpen([], "racer", "project/pending/new.md"),
			TooManyOpenDocumentsError,
		);
		// Opening the same document again, e.g. from a second tab, still works.
		reserveDocumentOpen([], "racer", pending[0]!);

		// Once connected, the connection counts instead; closing it frees the slot.
		finishDocumentOpen("racer", pending[1]!);
		throws(
			() =>
				reserveDocumentOpen(
					[openDocument(pending[1]!, ["racer"])],
					"racer",
					"project/pending/new.md",
				),
			TooManyOpenDocumentsError,
		);
		reserveDocumentOpen([openDocument(pending[1]!, [])], "racer", "project/pending/new.md");

		for (const name of [...pending, "project/pending/new.md"]) {
			finishDocumentOpen("racer", name);
			finishDocumentOpen("racer", name);
		}
	});

	test("stops counting opens that never connected", () => {
		const start = Date.now();
		for (const name of names("stale", MAX_OPEN_DOCUMENTS_PER_USER)) {
			reserveDocumentOpen([], "stale", name, start);
		}
		throws(
			() => reserveDocumentOpen([], "stale", "project/stale/new.md", start + 1000),
			TooManyOpenDocumentsError,
		);
		reserveDocumentOpen([], "stale", "project/stale/new.md", start + 61_000);
		finishDocumentOpen("stale", "project/stale/new.md");
		equal(MAX_OPEN_DOCUMENTS_PER_USER, 20);
	});
});
