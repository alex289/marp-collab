import { promoteUsersByEmail, type UserRole } from "../db/models/user.ts";
import { logger } from "../helpers/logger.ts";

export function parseAdminEmails(env: NodeJS.ProcessEnv = process.env): Set<string> {
	return new Set(
		(env.ADMIN_EMAILS ?? "")
			.split(",")
			.map((email) => email.trim().toLowerCase())
			.filter(Boolean),
	);
}

export function roleForNewUser(email: string, env?: NodeJS.ProcessEnv): UserRole {
	return parseAdminEmails(env).has(email.trim().toLowerCase()) ? "admin" : "user";
}

/** Only promotes: admins appointed in the admin panel are not listed in ADMIN_EMAILS. */
export function promoteConfiguredAdmins(env?: NodeJS.ProcessEnv): number {
	const promoted = promoteUsersByEmail(parseAdminEmails(env));
	if (promoted > 0) {
		logger.info({ promoted }, "Promoted users listed in ADMIN_EMAILS to admin");
	}
	return promoted;
}
