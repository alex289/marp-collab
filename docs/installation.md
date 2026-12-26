# Installation

MarpCollab is self-hosted with Docker Compose. You need Docker with the Compose plugin and an OAuth provider to log in with.

1. Download the [`docker-compose.yml`](../docker-compose.yml) into an empty directory:

   ```sh
   mkdir marp-collab && cd marp-collab
   curl -O https://raw.githubusercontent.com/alex289/marp-collab/refs/heads/main/docker-compose.yml
   ```

2. Create a `.env` file next to it:

   ```sh
   URL=http://localhost:8787
   # Generate with: openssl rand -base64 32
   AUTH_SECRET=

   AUTH_PROVIDER_0_NAME=My Provider
   AUTH_PROVIDER_0_CLIENT_ID=
   AUTH_PROVIDER_0_CLIENT_SECRET=
   AUTH_PROVIDER_0_DISCOVERY_URL=https://auth.example.com/.well-known/openid-configuration
   ```

   Register `http://localhost:8787/api/v1/auth/callback/0` as the redirect URI with your provider. See [Authentication](authentication.md) for providers without OIDC discovery and [Configuration](configuration.md) for all other settings.

3. Start it:

   ```sh
   docker compose up -d
   ```

The app is available at http://localhost:8787. The database and all project files live in `./data`, so [back up](backups.md) that directory. The bundled `gotenberg` service handles PDF export and needs no configuration.

## Public access

The port is published on `127.0.0.1` only. To expose MarpCollab publicly, put it behind a [reverse proxy](reverse-proxy.md) that terminates TLS, set `URL` to the public address and update the redirect URI.

Anyone who can sign in with your provider gets an account by default. See [Restricting sign-ups](authentication.md#restricting-sign-ups) to limit this.

## Updating

Pull the new image and recreate the containers:

```sh
docker compose pull && docker compose up -d
```
