export function callbackErrorDescription(error: string | null) {
	return error === "signup_disabled"
		? "New account sign-ups are restricted on this server. Contact your administrator."
		: "Please try again";
}

/** Better Auth appends its error to the callback URL, so an earlier error must not stay in it. */
export function withoutCallbackError(searchStr: string) {
	const search = new URLSearchParams(searchStr);
	search.delete("error");
	search.delete("error_description");
	return search.size > 0 ? `?${search}` : "";
}
