// Runs as its own process for Docker's HEALTHCHECK. Importing server modules here would open the
// database and run migrations on every probe.
type HealthcheckEnv = { HOSTNAME?: string; PORT?: string };

export function healthUrl(env: HealthcheckEnv): string {
	// Docker sets HOSTNAME and the server binds to it, so loopback may refuse connections.
	const host = env.HOSTNAME || "127.0.0.1";
	const urlHost = host.includes(":") ? `[${host}]` : host;
	return `http://${urlHost}:${env.PORT ?? 8787}/api/v1/health`;
}

export async function isHealthy(url: string, timeoutMs = 5000): Promise<boolean> {
	try {
		const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
		if (!response.ok) {
			return false;
		}
		const body = (await response.json()) as { ok?: unknown } | null;
		return body?.ok === true;
	} catch {
		return false;
	}
}

if (import.meta.main) {
	process.exit((await isHealthy(healthUrl(process.env))) ? 0 : 1);
}
