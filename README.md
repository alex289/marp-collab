# <div align="center"><img src="https://raw.githubusercontent.com/alex289/marp-collab/refs/heads/main/frontend/public/pwa-192x192.png" width="100"/> <br>MarpCollab</div>

<div align="center">
Realtime collaboration editor for marp presentations<br><br>

<a href="https://github.com/alex289/marp-collab/releases"><picture><source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/github/alex289/marp-collab/release.svg?logo=github&mode=dark&size=sm&variant=outline"><img alt="GitHub Release" src="https://shieldcn.dev/github/alex289/marp-collab/release.svg?logo=github&logoColor=%23181717&mode=light&size=sm&variant=outline"></picture></a>
<a href="https://github.com/alex289/marp-collab/issues"><picture><source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/github/alex289/marp-collab/issues.svg?logo=github&mode=dark&size=sm&variant=outline"><img alt="GitHub Issues" src="https://shieldcn.dev/github/alex289/marp-collab/issues.svg?logo=github&logoColor=%23181717&mode=light&size=sm&variant=outline"></picture></a>
<a href="https://github.com/alex289/marp-collab/blob/main/LICENSE"><picture><source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/github/alex289/marp-collab/license.svg?logo=opensourceinitiative&logoColor=%233da639&mode=dark&size=sm&variant=outline"><img alt="License" src="https://shieldcn.dev/github/alex289/marp-collab/license.svg?logo=opensourceinitiative&logoColor=%233da639&mode=light&size=sm&variant=outline"></picture></a>

<img src="https://raw.githubusercontent.com/alex289/marp-collab/refs/heads/main/.github/demo.png" width="600"/>
</div>

MarpCollab is a realtime collaboration editor for [Marp](https://marp.app/) presentations. It allows multiple users to edit the same presentation simultaneously, with changes reflected in real-time.

## Features

- **Realtime collaboration** – edit decks together with live preview
- **Presenter view** – speaker notes, timer, synced audience windows and [live demos](docs/live-demos.md)
- **Markdown includes** – reuse slides from other files with `<!-- @include: intro.md -->` ([docs](docs/markdown-includes.md))
- **Tailwind CSS** – style slides with utility classes via `tailwind: true` ([docs](docs/tailwind.md))
- **Slide transitions** – animate slide changes with `transition: fade` or keyframes from your theme ([docs](docs/slide-transitions.md))
- **Git sync** – pull from and push to a Git repository
- **PDF export**
- **AI editing via MCP** – let AI assistants create, edit and version decks at `${URL}/mcp` ([docs](docs/mcp.md))

## Getting Started

MarpCollab is self-hosted with Docker Compose. You need Docker with the Compose plugin and an OAuth provider to log in with.

1. Grab the [`docker-compose.yml`](https://github.com/alex289/marp-collab/blob/main/docker-compose.yml) into an empty directory:

   ```sh
   mkdir marp-collab && cd marp-collab
   curl -O https://raw.githubusercontent.com/alex289/marp-collab/refs/heads/main/docker-compose.yml
   ```

2. Create a `.env` file next to it (See [Configuration](#configuration) for all available settings)

3. Start it:

   ```sh
   docker compose up -d
   ```

The app is available at http://localhost:8787. The database and all project files live in `./data` (see [Backups](#backups)). The bundled `gotenberg` service handles PDF export and needs no configuration.

To update, pull the new image and recreate the containers:

```sh
docker compose pull && docker compose up -d
```

> [!NOTE]
> The port is published on `127.0.0.1` only. To expose MarpCollab publicly, put it behind a reverse proxy that terminates TLS and set `URL` to the public address.

### Backups

> [!WARNING]
> Don't copy `./data/db.sqlite` while MarpCollab is running. The database uses SQLite's WAL mode, so a plain copy can be corrupt or miss recent changes.

- **Cold backup**: stop the app, copy `./data` and start it again:

  ```sh
  docker compose stop marp-collab
  cp -a ./data "./data-backup-$(date +%F)"
  docker compose start marp-collab
  ```

- **Online backup without downtime**: take a database snapshot with the built-in command, then back up `./data/backups/db.sqlite` and `./data/presentations/`, but not the live `db.sqlite*` files:

  ```sh
  docker compose exec marp-collab node ./bin/backup.js /app/data/backups/db.sqlite
  ```

To restore, stop the app, replace `db.sqlite` and `presentations/`, and remove any old `db.sqlite-wal` and `db.sqlite-shm` before starting it again. See [Backup and restore](docs/backups.md) for the full steps.

### Configuration

All settings are configured via environment variables.

#### Basic

| Variable      | Default | Description                                                                                                                                                                                                                           |
| ------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `URL`         | —       | Public base URL of the app (e.g. `https://example.com`). Used by Better Auth as the trusted origin. **Required.**                                                                                                                     |
| `AUTH_SECRET` | —       | Random secret of at least 32 characters (e.g. `openssl rand -base64 32`) used to sign sessions and encrypt stored Git credentials. The server refuses to start with a shorter or placeholder value outside development. **Required.** |

PDF export and MCP slide previews require Gotenberg 9 with Chromium. The Compose files use `gotenberg/gotenberg:9.4.0-chromium`. Update the image tag in your existing Compose file to use the smaller renderer.

Register `${URL}/api/v1/auth/callback/<n>` as the redirect URI with each OAuth provider (for example, `https://slides.example.com/api/v1/auth/callback/0`). When upgrading from Better Auth 1.6, replace the previous `/api/v1/auth/oauth2/callback/<n>` redirect URI and restart any sign-ins in progress. Providers must support PKCE, which is now enabled by default.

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

If Better Auth reports that discovery left no usable authorization endpoint or token exchange, check `AUTH_PROVIDER_<n>_DISCOVERY_URL` from inside the app container. It should return HTTP 200 with the provider's OIDC metadata JSON, including `authorization_endpoint` and `token_endpoint`. Verify that the container can resolve the hostname and reach it over HTTPS, and that the discovery route is accessible without login. The login page can still show the configured provider while discovery is unavailable.

#### Restricting sign-ups

By default, anyone who can sign in with a configured provider gets an account. Use these settings to limit who can create one:

| Variable                     | Default | Description                                                                                                                     |
| ---------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `AUTH_DISABLE_SIGNUP`        | `false` | Set to `true` to block all new accounts. Takes precedence over the allowlists.                                                  |
| `AUTH_ALLOWED_EMAILS`        | —       | Comma-separated email addresses that may sign up.                                                                               |
| `AUTH_ALLOWED_EMAIL_DOMAINS` | —       | Comma-separated email domains that may sign up (e.g. `example.com`). Subdomains are not included and must be listed separately. |

If either allowlist is set, a new user must match at least one entry in either list. Matching ignores case. Existing users can always sign in, so these settings do not remove access from accounts that already exist.

The allowlists rely on the email address reported by the OAuth provider, so only use them with providers that verify email addresses.

#### Administrators

Administrators can open the admin panel at `/admin`, or with the Admin link in the presentation library, to see all users, presentations and storage use, promote or demote administrators, delete users, and transfer presentations to another owner.

| Variable       | Default | Description                                                                                                                                                             |
| -------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ADMIN_EMAILS` | —       | Comma-separated, case-insensitive list of email addresses. Matching users become administrators when the server starts, and new users when they sign in the first time. |

Removing an address does not demote the user; use the admin panel for that. A listed user who was demoted becomes an administrator again on the next start. The email address comes from your OAuth provider, so only list addresses if every configured provider verifies them.

#### Reverse proxy

See the [reverse proxy guide](docs/reverse-proxy.md) for Caddy, Traefik and Nginx examples. Caddy and Traefik work with minimal configuration. Nginx needs explicit body size, WebSocket and timeout settings.

For per-client auth rate limits, keep the app port behind your reverse proxy and have the proxy overwrite the client IP header with the verified client address. Better Auth reads `X-Forwarded-For` by default and expects a single IP. If your proxy sets a different header, such as `X-Real-IP`, set `AUTH_IP_ADDRESS_HEADER` to that header name.

If the header contains a chain of addresses, set `AUTH_TRUSTED_PROXIES` to a comma-separated list of the trusted proxy IPs or CIDR ranges in that chain. Better Auth walks the chain from right to left and uses the first untrusted address. If it cannot resolve a client IP, requests share a rate-limit bucket per auth path.

#### Advanced

These settings are not required to be set, but can be used to customize the app's behavior.

| Variable                                | Default                 | Description                                                                                                                                                      |
| --------------------------------------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PORT`                                  | `8787`                  | Port the HTTP server listens on.                                                                                                                                 |
| `HOSTNAME`                              | _(all interfaces)_      | Hostname/IP to bind the server to.                                                                                                                               |
| `NODE_ENV`                              | —                       | Set to `development` to enable dev mode (disables static frontend serving).                                                                                      |
| `DATA_PATH`                             | `./data`                | Directory for the SQLite database and all project files.                                                                                                         |
| `MAX_BODY_SIZE_MB`                      | `200`                   | Maximum request body size in megabytes for file uploads and project imports. Other requests are limited to 1 MB (4 MB for MCP).                                  |
| `MAX_USER_STORAGE_MB`                   | `5120`                  | Storage quota per user in megabytes, across all projects they own. Uploads, imports and new files beyond it are refused.                                         |
| `LOG_LEVEL`                             | `info`                  | Log level (`trace`, `debug`, `info`, `warn`, `error`, `fatal`).                                                                                                  |
| `GOTENBERG_URL`                         | `http://gotenberg:3000` | Base URL of the Gotenberg service that renders PDF exports and slide images. The default matches the bundled Compose service.                                    |
| `MCP_ALLOW_DYNAMIC_CLIENT_REGISTRATION` | `false`                 | Set to `true` to let unauthenticated MCP clients register themselves. Only needed for clients without Client ID Metadata Document support ([docs](docs/mcp.md)). |
| `AUTH_RATE_LIMIT_ENABLED`               | `true`                  | Set to `false` to disable rate limiting on the auth endpoints. Any other value keeps it enabled.                                                                 |
| `BETTER_AUTH_SECRETS`                   | —                       | Versioned secrets for [rotating the auth secret](#rotating-the-auth-secret).                                                                                     |

#### Rotating the auth secret

Set `BETTER_AUTH_SECRETS` to a comma-separated list of `<version>:<secret>` pairs, with the current secret first:

```sh
BETTER_AUTH_SECRETS=2:<new-secret>,1:<old-secret>
```

Versions must be unique non-negative integers, and each secret must meet the same requirements as `AUTH_SECRET`. Better Auth uses the first entry to sign sessions and encrypt new data, and the others only to decrypt existing data. Changing the first secret signs users out.

Keep `AUTH_SECRET` set to its existing value. It is still required, and it still encrypts stored Git credentials and signs asset URLs. Changing it makes stored Git credentials unreadable.

#### Custom certificate authorities

If your OAuth provider or Git server uses a certificate from a private CA, mount the CA certificate into the container and configure Node.js to trust it. These standard Node.js variables apply to the server and are also passed to the separate processes that run Git sync:

| Variable              | Default | Description                                                                                       |
| --------------------- | ------- | ------------------------------------------------------------------------------------------------- |
| `NODE_EXTRA_CA_CERTS` | —       | Path to a PEM file with additional CA certificates to trust.                                      |
| `NODE_USE_SYSTEM_CA`  | —       | Set to `1` to also trust the CA certificates in the system store.                                 |
| `SSL_CERT_FILE`       | —       | Overrides the system store's certificate file. On Linux, use it with `NODE_USE_SYSTEM_CA=1`.      |
| `SSL_CERT_DIR`        | —       | Overrides the system store's certificate directory. On Linux, use it with `NODE_USE_SYSTEM_CA=1`. |

#### Security audit log

The server log includes security-relevant events: sign-ups, sessions, failed or rate-limited authentication, MCP consent and rejected MCP tokens, project creation, import and deletion, collaborator and Git connection changes, role changes, user deletions and ownership transfers by administrators, and collaboration connections closed after repeated access denials. Each entry has `audit: true`, an `event` name such as `project.collaborator.added`, an `outcome`, and, where known, the acting user, the target, and the client IP. It never contains tokens, passwords, or cookies.

Successful events are logged at `info`; failures, denials, and revocations at `warn`. Setting `LOG_LEVEL` to `warn` therefore hides part of the audit log. Rate-limited requests and rejected MCP requests that a client repeats are logged at most once per minute.

## Contribute

You're very welcome to contribute to MarpCollab! Please follow the [contribution guide](https://github.com/alex289/marp-collab/blob/main/CONTRIBUTING.md) to get started.
