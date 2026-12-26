import { db } from "../db.ts";

type GrantRow = {
	clientId: string;
	scopes: string;
	createdAt: string | number;
	updatedAt: string | number;
};

type TokenRow = GrantRow & {
	expiresAt: string | number;
	isRefreshToken: number;
};

type ClientRow = {
	clientId: string;
	name: string | null;
	uri: string | null;
};

type McpClient = {
	clientId: string;
	name: string | null;
	uri: string | null;
	scopes: string[];
	createdAt: Date;
	updatedAt: Date;
	hasOfflineAccess: boolean;
	activeTokenCount: number;
};

const preparedStatements = {
	getConsents: db.prepare(`
        select clientId, scopes, createdAt, updatedAt
        from oauthConsent
        where userId = ?
    `),
	getUnrevokedTokens: db.prepare(`
        select clientId, scopes, createdAt, createdAt as updatedAt, expiresAt, 1 as isRefreshToken
        from oauthRefreshToken
        where userId = @userId and revoked is null
        union all
        select clientId, scopes, createdAt, createdAt as updatedAt, expiresAt, 0 as isRefreshToken
        from oauthAccessToken
        where userId = @userId and revoked is null
    `),
	getClients: db.prepare(`
        select clientId, name, uri
        from oauthClient
        where clientId in (select value from json_each(?))
    `),
	getConsentDates: db.prepare(`
        select createdAt
        from oauthConsent
        where userId = ? and clientId = ?
    `),
	deleteAccessTokens: db.prepare(`
        delete from oauthAccessToken where userId = ? and clientId = ?
    `),
	deleteRefreshTokens: db.prepare(`
        delete from oauthRefreshToken where userId = ? and clientId = ?
    `),
	deleteConsents: db.prepare(`
        delete from oauthConsent where userId = ? and clientId = ?
    `),
	// CASE guarantees that json_extract never sees another plugin's non-JSON value.
	deleteAuthorizationCodes: db.prepare(`
        delete from verification
        where case
            when json_valid(value) then
                json_extract(value, '$.type') = 'authorization_code'
                and json_extract(value, '$.userId') = ?
                and json_extract(value, '$.query.client_id') = ?
            else 0
        end
    `),
};

function parseScopes(scopes: string): string[] {
	try {
		const parsed: unknown = JSON.parse(scopes);
		return Array.isArray(parsed)
			? parsed.filter((scope): scope is string => typeof scope === "string")
			: [];
	} catch {
		return [];
	}
}

/** Lists the OAuth clients that hold a consent or an active token of the user, newest first. */
export function getMcpClientsByUserId(userId: string, now = Date.now()): McpClient[] {
	const consents = preparedStatements.getConsents.all(userId) as GrantRow[];
	const tokens = (preparedStatements.getUnrevokedTokens.all({ userId }) as TokenRow[]).filter(
		(token) => new Date(token.expiresAt).getTime() > now,
	);

	const grantsByClientId = Map.groupBy([...consents, ...tokens], (grant) => grant.clientId);
	const tokensByClientId = Map.groupBy(tokens, (token) => token.clientId);
	const clients = preparedStatements.getClients.all(
		JSON.stringify([...grantsByClientId.keys()]),
	) as ClientRow[];

	return clients
		.map((client) => {
			const grants = grantsByClientId.get(client.clientId) ?? [];
			const activeTokens = tokensByClientId.get(client.clientId) ?? [];
			return {
				clientId: client.clientId,
				name: client.name,
				uri: client.uri,
				scopes: [...new Set(grants.flatMap((grant) => parseScopes(grant.scopes)))],
				createdAt: new Date(
					Math.min(...grants.map((grant) => new Date(grant.createdAt).getTime())),
				),
				updatedAt: new Date(
					Math.max(...grants.map((grant) => new Date(grant.updatedAt).getTime())),
				),
				hasOfflineAccess: activeTokens.some((token) => token.isRefreshToken === 1),
				activeTokenCount: activeTokens.length,
			};
		})
		.sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime());
}

/**
 * Whether the user's current consent for the client covers a token issued at `issuedAtSeconds`.
 * Tokens older than the consent belong to an earlier grant that was revoked.
 */
export function hasMcpGrant(userId: string, clientId: string, issuedAtSeconds: number): boolean {
	const consents = preparedStatements.getConsentDates.all(userId, clientId) as Array<
		Pick<GrantRow, "createdAt">
	>;
	return consents.some(
		(consent) => new Date(consent.createdAt).getTime() <= issuedAtSeconds * 1000,
	);
}

/**
 * Ends everything the user granted to the client. Returns false when there was nothing to revoke.
 *
 * Refresh tokens are deleted instead of marked revoked: Better Auth still answers a revoked token
 * within its reuse interval, and pending authorization codes could be exchanged for new tokens.
 */
export const revokeMcpClient = db.transaction((userId: string, clientId: string): boolean => {
	preparedStatements.deleteAuthorizationCodes.run(userId, clientId);
	const accessTokens = preparedStatements.deleteAccessTokens.run(userId, clientId).changes;
	const refreshTokens = preparedStatements.deleteRefreshTokens.run(userId, clientId).changes;
	const consents = preparedStatements.deleteConsents.run(userId, clientId).changes;
	return accessTokens + refreshTokens + consents > 0;
});
