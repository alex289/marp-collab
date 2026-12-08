import assert from "node:assert/strict";
import test from "node:test";
import {
	findPresenterImage,
	getNextPresenterChange,
	getPresenterBadgeColor,
	getPresenterInitials,
	parseSlidePresenterComments,
	resolvePresenterBadge,
	resolveSafePresenterImageUrl,
} from "./presenter-comments.ts";

test("uses an explicit presenter comment as metadata", () => {
	assert.deepEqual(
		parseSlidePresenterComments(["Remember the demo", " Presenter: Alice ", "Show the chart"]),
		{
			presenter: "Alice",
			demo: null,
			speakerNotes: ["Remember the demo", "Show the chart"],
		},
	);
});

test("keeps plain comments as speaker notes", () => {
	assert.deepEqual(parseSlidePresenterComments(["Alice", "Remember the demo"]), {
		presenter: null,
		demo: null,
		speakerNotes: ["Alice", "Remember the demo"],
	});
});

test("returns no presenter for a slide without comments", () => {
	assert.deepEqual(parseSlidePresenterComments([]), {
		presenter: null,
		demo: null,
		speakerNotes: [],
	});
});

test("marks a slide as a live demo with an optional title", () => {
	assert.deepEqual(parseSlidePresenterComments(["Demo: Login flow", "Open the admin panel"]), {
		presenter: null,
		demo: "Login flow",
		speakerNotes: ["Open the admin panel"],
	});
	assert.equal(parseSlidePresenterComments(["demo"]).demo, "");
	assert.equal(parseSlidePresenterComments(["demo:"]).demo, "");
});

test("shows only the first line of a demo marker to the audience", () => {
	assert.deepEqual(
		parseSlidePresenterComments([
			"demo: Login flow\nLog in as admin / secret\n\nThen open settings",
		]),
		{
			presenter: null,
			demo: "Login flow",
			speakerNotes: ["Log in as admin / secret\n\nThen open settings"],
		},
	);
	assert.deepEqual(parseSlidePresenterComments(["demo\nPrivate steps"]), {
		presenter: null,
		demo: "",
		speakerNotes: ["Private steps"],
	});
});

test("keeps further demo markers on the same slide as speaker notes", () => {
	assert.deepEqual(parseSlidePresenterComments(["demo: First", "demo: Second"]), {
		presenter: null,
		demo: "First",
		speakerNotes: ["demo: Second"],
	});
});

test("keeps notes that only mention a demo as speaker notes", () => {
	assert.deepEqual(parseSlidePresenterComments(["demo time", "Remember the demo"]), {
		presenter: null,
		demo: null,
		speakerNotes: ["demo time", "Remember the demo"],
	});
});

test("detects a presenter handoff on the next slide", () => {
	assert.equal(getNextPresenterChange("Alice", "Bob"), "Bob");
	assert.equal(getNextPresenterChange("Alice", "alice"), null);
	assert.equal(getNextPresenterChange("Alice", null), null);
});

test("finds an image belonging to the named presenter", () => {
	assert.equal(
		findPresenterImage("ALICE", [
			{ name: "Bob", image: "bob.png" },
			{ name: "Alice", image: "alice.png" },
		]),
		"alice.png",
	);
});

test("returns no presenter image when the user has none or is unknown", () => {
	assert.equal(findPresenterImage("Alice", [{ name: "Alice", image: null }]), null);
	assert.equal(findPresenterImage("Alice", [{ name: "Bob", image: "bob.png" }]), null);
});

test("derives compact initials for presenter badges", () => {
	assert.equal(getPresenterInitials("Alice"), "A");
	assert.equal(getPresenterInitials("Test User"), "TU");
	assert.equal(getPresenterInitials("Jean Luc Picard"), "JP");
	assert.equal(getPresenterInitials("  alex  "), "A");
	assert.equal(getPresenterInitials("ßeta Test"), "ST");
	assert.equal(getPresenterInitials("😀 Alice"), "😀");
	assert.equal(getPresenterInitials("🇩🇪 Alice"), "🇩🇪");
	assert.equal(getPresenterInitials("👨‍👩‍👧 Team"), "👨‍👩‍👧");
	assert.equal(getPresenterInitials("Alice 😀"), "A");
	assert.equal(getPresenterInitials("   "), "");
});

test("resolves presenter badge image and stable high-contrast color", () => {
	const beforeCollaborators = resolvePresenterBadge("ALICE", []);
	const afterCollaborators = resolvePresenterBadge(
		"ALICE",
		[
			{ name: "Alice", image: null },
			{ name: "Alice", image: "/avatars/alice.png" },
		],
		"https://slides.example/presentations/1",
	);

	assert.deepEqual(afterCollaborators, {
		name: "ALICE",
		initials: "A",
		image: "https://slides.example/avatars/alice.png",
		color: getPresenterBadgeColor("alice"),
	});
	assert.equal(beforeCollaborators?.color, afterCollaborators?.color);

	const lower = resolvePresenterBadge("bob smith", []);
	const upper = resolvePresenterBadge("Bob Smith", []);
	assert.ok(lower && upper);
	assert.equal(lower.initials, "BS");
	assert.equal(lower.image, null);
	assert.equal(lower.color, upper.color);
	assert.equal(lower.color, getPresenterBadgeColor("bob smith"));

	const unsafeImage = resolvePresenterBadge("Alice", [
		{ name: "Alice", image: "javascript:alert(1)" },
	]);
	assert.equal(unsafeImage?.image, null);

	assert.equal(resolvePresenterBadge(null, []), null);
	assert.equal(resolvePresenterBadge("   ", []), null);
});

test("allows only safe http, https, and data image URLs for presenter avatars", () => {
	assert.equal(
		resolveSafePresenterImageUrl("https://example.com/avatar.png"),
		"https://example.com/avatar.png",
	);
	assert.equal(
		resolveSafePresenterImageUrl("/avatars/alice.png", "https://slides.example/presentations/1"),
		"https://slides.example/avatars/alice.png",
	);
	assert.equal(
		resolveSafePresenterImageUrl("data:image/png;base64,AAAA"),
		"data:image/png;base64,AAAA",
	);
	assert.equal(
		resolveSafePresenterImageUrl("javascript:alert(1)", "https://slides.example/"),
		null,
	);
	assert.equal(resolveSafePresenterImageUrl("data:text/html,<script>alert(1)</script>"), null);
	assert.equal(resolveSafePresenterImageUrl("/relative.png"), null);
	assert.equal(resolveSafePresenterImageUrl(null), null);
});
