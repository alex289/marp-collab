const MIN_AUTH_SECRET_LENGTH = 32;
/** The value in `backend/.env.example`, so a fresh development checkout works without setup. */
export const DEV_AUTH_SECRET = "dev-only-auth-secret-do-not-use-in-production";
const PLACEHOLDER_SECRETS = new Set([
	"your-secret-key",
	"changeme",
	"change-me",
	"secret",
	DEV_AUTH_SECRET,
]);

/**
 * AUTH_SECRET signs session cookies, asset tokens and the key for stored Git credentials.
 * Better Auth only warns about weak values, but anyone who knows the secret can forge a session
 * for any user, so refuse placeholders and short values outside development.
 */
export function authSecretProblem(secret: string | undefined): string | null {
	if (!secret) {
		return "AUTH_SECRET is not set";
	}
	if (PLACEHOLDER_SECRETS.has(secret.trim().toLowerCase())) {
		return "AUTH_SECRET is a placeholder value";
	}
	if (secret.length < MIN_AUTH_SECRET_LENGTH) {
		return `AUTH_SECRET must be at least ${MIN_AUTH_SECRET_LENGTH} characters`;
	}
	return null;
}
