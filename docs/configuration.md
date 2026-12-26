# Configuration

MarpCollab is configured with environment variables. With the bundled `docker-compose.yml`, set them in the `.env` file next to it and run `docker compose up -d` to apply changes.

## Required settings

| Variable      | Default | Description                                                                                                                                                                                                                           |
| ------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `URL`         | —       | Public base URL of the app (e.g. `https://example.com`). Used by Better Auth as the trusted origin. **Required.**                                                                                                                     |
| `AUTH_SECRET` | —       | Random secret of at least 32 characters (e.g. `openssl rand -base64 32`) used to sign sessions and encrypt stored Git credentials. The server refuses to start with a shorter or placeholder value outside development. **Required.** |

You also need at least one [OAuth provider](authentication.md#oauth-providers).

## Authentication settings

See [Authentication](authentication.md) for the `AUTH_PROVIDER_<n>_*` variables, [sign-up restrictions](authentication.md#restricting-sign-ups), [administrators](authentication.md#administrators) and [secret rotation](authentication.md#rotating-the-auth-secret).

## Optional settings

| Variable                                | Default                 | Description                                                                                                                                                 |
| --------------------------------------- | ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PORT`                                  | `8787`                  | Port the HTTP server listens on.                                                                                                                            |
| `HOSTNAME`                              | _(all interfaces)_      | Hostname/IP to bind the server to.                                                                                                                          |
| `NODE_ENV`                              | —                       | Set to `development` to enable dev mode (disables static frontend serving).                                                                                 |
| `DATA_PATH`                             | `./data`                | Directory for the SQLite database and all project files.                                                                                                    |
| `MAX_BODY_SIZE_MB`                      | `200`                   | Maximum request body size in megabytes for file uploads and project imports. Other requests are limited to 1 MB (4 MB for MCP).                             |
| `MAX_USER_STORAGE_MB`                   | `5120`                  | Storage quota per user in megabytes, across all projects they own. Uploads, imports and new files beyond it are refused.                                    |
| `LOG_LEVEL`                             | `info`                  | Log level (`trace`, `debug`, `info`, `warn`, `error`, `fatal`).                                                                                             |
| `GOTENBERG_URL`                         | `http://gotenberg:3000` | Base URL of the Gotenberg service that renders PDF exports and slide images. The default matches the bundled Compose service.                               |
| `MCP_ALLOW_DYNAMIC_CLIENT_REGISTRATION` | `false`                 | Set to `true` to let unauthenticated MCP clients register themselves. Only needed for clients without Client ID Metadata Document support ([docs](mcp.md)). |
| `AUTH_RATE_LIMIT_ENABLED`               | `true`                  | Set to `false` to disable rate limiting on the auth endpoints. Any other value keeps it enabled.                                                            |
| `BETTER_AUTH_SECRETS`                   | —                       | Versioned secrets for [rotating the auth secret](authentication.md#rotating-the-auth-secret).                                                               |

## Reverse proxy settings

Only needed for per-client auth rate limits behind a CDN or a proxy with a custom header. See [client IP addresses](reverse-proxy.md#client-ip-addresses).

| Variable                 | Default           | Description                                                                                           |
| ------------------------ | ----------------- | ----------------------------------------------------------------------------------------------------- |
| `AUTH_IP_ADDRESS_HEADER` | `X-Forwarded-For` | Header that contains the client IP. Only use a header that your proxy always overwrites.              |
| `AUTH_TRUSTED_PROXIES`   | —                 | Comma-separated IPs or CIDR ranges of trusted proxies, for headers that contain a chain of addresses. |

## Gotenberg

PDF export and MCP slide previews require Gotenberg 9 with Chromium. The Compose files use `gotenberg/gotenberg:9.4.0-chromium`. If your Compose file has an older image tag, update it to use this smaller, Chromium-only image.

## Custom certificate authorities

If your OAuth provider or Git server uses a certificate from a private CA, mount the CA certificate into the container and configure Node.js to trust it. These standard Node.js variables apply to the server and are also passed to the separate processes that run Git sync:

| Variable              | Default | Description                                                                                       |
| --------------------- | ------- | ------------------------------------------------------------------------------------------------- |
| `NODE_EXTRA_CA_CERTS` | —       | Path to a PEM file with additional CA certificates to trust.                                      |
| `NODE_USE_SYSTEM_CA`  | —       | Set to `1` to also trust the CA certificates in the system store.                                 |
| `SSL_CERT_FILE`       | —       | Overrides the system store's certificate file. On Linux, use it with `NODE_USE_SYSTEM_CA=1`.      |
| `SSL_CERT_DIR`        | —       | Overrides the system store's certificate directory. On Linux, use it with `NODE_USE_SYSTEM_CA=1`. |
