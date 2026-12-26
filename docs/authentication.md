# Authentication

MarpCollab has no local accounts. Users sign in with an OAuth or OpenID Connect provider that you configure through environment variables.

## OAuth providers

At least one OAuth provider must be configured. Each provider is identified by a numeric index `<n>` starting at `0`:

| Variable                              | Default                | Description                                                                                                                                      |
| ------------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `AUTH_PROVIDER_<n>_NAME`              | —                      | Display name shown on the login page. **Required.**                                                                                              |
| `AUTH_PROVIDER_<n>_CLIENT_ID`         | —                      | OAuth client ID. **Required.**                                                                                                                   |
| `AUTH_PROVIDER_<n>_CLIENT_SECRET`     | —                      | OAuth client secret. **Required.**                                                                                                               |
| `AUTH_PROVIDER_<n>_DISCOVERY_URL`     | —                      | OIDC discovery URL (`.well-known/openid-configuration`). **Required** unless the authorization and token URLs are set.                           |
| `AUTH_PROVIDER_<n>_AUTHORIZATION_URL` | _(from discovery)_     | OAuth authorization endpoint. **Required** without a discovery URL.                                                                              |
| `AUTH_PROVIDER_<n>_TOKEN_URL`         | _(from discovery)_     | OAuth token endpoint. **Required** without a discovery URL.                                                                                      |
| `AUTH_PROVIDER_<n>_USER_INFO_URL`     | _(from discovery)_     | Endpoint that returns the user's profile. Without a discovery URL, set it unless the provider returns an ID token with `sub` and `email` claims. |
| `AUTH_PROVIDER_<n>_SCOPES`            | `openid,email,profile` | Comma-separated OAuth scopes.                                                                                                                    |

For providers without OIDC discovery, leave `AUTH_PROVIDER_<n>_DISCOVERY_URL` unset and configure the endpoints manually. If you set both, the manual URLs take precedence over the discovered ones.

### Redirect URI

Register `${URL}/api/v1/auth/callback/<n>` as the redirect URI with each OAuth provider (for example, `https://slides.example.com/api/v1/auth/callback/0`). Providers must support PKCE.

When upgrading from a MarpCollab version that used Better Auth 1.6, replace the previous `/api/v1/auth/oauth2/callback/<n>` redirect URI and restart any sign-ins in progress.

### Troubleshooting discovery

If Better Auth reports that discovery left no usable authorization endpoint or token exchange, check `AUTH_PROVIDER_<n>_DISCOVERY_URL` from inside the app container. It should return HTTP 200 with the provider's OIDC metadata JSON, including `authorization_endpoint` and `token_endpoint`. Verify that the container can resolve the hostname and reach it over HTTPS, and that the discovery route is accessible without login. The login page can still show the configured provider while discovery is unavailable.

## Restricting sign-ups

By default, anyone who can sign in with a configured provider gets an account. Use these settings to limit who can create one:

| Variable                     | Default | Description                                                                                                                     |
| ---------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `AUTH_DISABLE_SIGNUP`        | `false` | Set to `true` to block all new accounts. Takes precedence over the allowlists.                                                  |
| `AUTH_ALLOWED_EMAILS`        | —       | Comma-separated email addresses that may sign up.                                                                               |
| `AUTH_ALLOWED_EMAIL_DOMAINS` | —       | Comma-separated email domains that may sign up (e.g. `example.com`). Subdomains are not included and must be listed separately. |

If either allowlist is set, a new user must match at least one entry in either list. Matching ignores case. Existing users can always sign in, so these settings do not remove access from accounts that already exist.

The allowlists rely on the email address reported by the OAuth provider, so only use them with providers that verify email addresses.

## Administrators

Administrators can open the admin panel at `/admin`, or with the Admin link in the presentation library, to see all users, presentations and storage use, promote or demote administrators, delete users, and transfer presentations to another owner.

| Variable       | Default | Description                                                                                                                                                             |
| -------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ADMIN_EMAILS` | —       | Comma-separated, case-insensitive list of email addresses. Matching users become administrators when the server starts, and new users when they sign in the first time. |

Removing an address does not demote the user; use the admin panel for that. A listed user who was demoted becomes an administrator again on the next start. The email address comes from your OAuth provider, so only list addresses if every configured provider verifies them.

## Rotating the auth secret

Set `BETTER_AUTH_SECRETS` to a comma-separated list of `<version>:<secret>` pairs, with the current secret first:

```sh
BETTER_AUTH_SECRETS=2:<new-secret>,1:<old-secret>
```

Versions must be unique non-negative integers, and each secret must meet the same requirements as `AUTH_SECRET`. Better Auth uses the first entry to sign sessions and encrypt new data, and the others only to decrypt existing data. Changing the first secret signs users out.

Keep `AUTH_SECRET` set to its existing value. It is still required, and it still encrypts stored Git credentials and signs asset URLs. Changing it makes stored Git credentials unreadable.
