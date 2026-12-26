import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { callbackErrorDescription, withoutCallbackError } from "./login-error.ts";

describe("callbackErrorDescription", () => {
	test("explains a sign-up rejected by the instance policy", () => {
		assert.match(callbackErrorDescription("signup_disabled"), /sign-ups are restricted/);
	});

	test("keeps the generic message for other errors", () => {
		assert.equal(callbackErrorDescription("access_denied"), "Please try again");
		assert.equal(callbackErrorDescription(""), "Please try again");
	});
});

describe("withoutCallbackError", () => {
	test("removes only the callback error parameters", () => {
		assert.equal(withoutCallbackError("?error=signup_disabled&error_description=No+sign-ups"), "");
		assert.equal(
			withoutCallbackError("?client_id=abc&error=access_denied&scope=a+b&sig=x%2By%3D"),
			"?client_id=abc&scope=a+b&sig=x%2By%3D",
		);
	});

	test("leaves a search string without an error unchanged", () => {
		assert.equal(withoutCallbackError(""), "");
		assert.equal(withoutCallbackError("?autoSignIn=false"), "?autoSignIn=false");
	});
});
