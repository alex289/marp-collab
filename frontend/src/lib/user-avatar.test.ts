import assert from "node:assert/strict";
import test from "node:test";
import {
	getUserAvatarBackground,
	getUserColor,
	getUserInitials,
	USER_COLOR_PALETTE,
} from "./user-avatar.ts";

function luminance(hex: string): number {
	const [red, green, blue] = [1, 3, 5].map((start) => {
		const channel = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
		return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
}

function contrast(first: string, second: string): number {
	const [darker, lighter] = [luminance(first), luminance(second)].sort((a, b) => a - b);
	return (lighter! + 0.05) / (darker! + 0.05);
}

test("keeps every user color readable with white text and visible on the dark editor", () => {
	for (const color of USER_COLOR_PALETTE) {
		assert.ok(contrast(color, "#ffffff") >= 4.5, `${color} is too light for white text`);
		assert.ok(contrast(color, "#171717") >= 3, `${color} is too dark for a cursor`);
	}
});

test("gives a name the same color regardless of case and surrounding spaces", () => {
	assert.equal(getUserColor("Bob Smith"), getUserColor("  bob smith "));
	assert.ok(getUserAvatarBackground("Bob Smith").includes(getUserColor("Bob Smith")));
	assert.match(getUserColor(""), /^#[0-9a-f]{6}$/);
});

test("derives compact initials", () => {
	assert.equal(getUserInitials("Alice"), "A");
	assert.equal(getUserInitials("Test User"), "TU");
	assert.equal(getUserInitials("Jean Luc Picard"), "JP");
	assert.equal(getUserInitials("  alex  "), "A");
	assert.equal(getUserInitials("ßeta Test"), "ST");
	assert.equal(getUserInitials("😀 Alice"), "😀");
	assert.equal(getUserInitials("🇩🇪 Alice"), "🇩🇪");
	assert.equal(getUserInitials("👨‍👩‍👧 Team"), "👨‍👩‍👧");
	assert.equal(getUserInitials("Alice 😀"), "A");
	assert.equal(getUserInitials("   "), "");
});

test("limits initials to one letter for very small avatars", () => {
	assert.equal(getUserInitials("Test User", 1), "T");
	assert.equal(getUserInitials("   ", 1), "");
});
