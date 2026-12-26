# Reverse proxy

MarpCollab serves the web app, API, WebSocket and MCP endpoint from one port (`8787`). Put a
reverse proxy in front of it to terminate TLS, forward the whole domain to that port, and set
`URL` to the public address, for example `URL=https://slides.example.com`.

| Proxy               | What you need to configure                                                        |
| ------------------- | --------------------------------------------------------------------------------- |
| [Caddy](#caddy)     | Nothing beyond `reverse_proxy`.                                                   |
| [Traefik](#traefik) | A router and the service port. Raise one timeout if uploads can take over 60 s.   |
| [Nginx](#nginx)     | Body size, WebSocket headers and read timeout. The defaults break these features. |

The examples use `slides.example.com`. Caddy and Nginx connect to `127.0.0.1:8787`, where the
bundled `docker-compose.yml` publishes the app. If the proxy runs in a container, `127.0.0.1` is
the proxy container itself. Attach both containers to a shared Docker network, use
`marp-collab:8787` instead, and set `HOSTNAME=0.0.0.0` for the app. Docker sets `HOSTNAME` to the
container ID, so an app container on several networks otherwise listens on only one of them, and the
proxy may get connection errors.

## Caddy

```caddyfile
slides.example.com {
	reverse_proxy 127.0.0.1:8787
}
```

Caddy obtains the certificate, proxies WebSockets, and has no default body size limit or response
timeout that affects MarpCollab. It also replaces client-supplied `X-Forwarded-For` values, so auth
rate limits work per client without further settings. Behind a CDN or another proxy, see
[Client IP addresses](#client-ip-addresses).

## Traefik

Traefik forwards WebSockets, all paths and large request bodies without extra middleware. It
only limits the body size if you add a `buffering` middleware yourself.

With the Docker provider, save this as `docker-compose.override.yml` next to `docker-compose.yml`:

```yaml
services:
  marp-collab:
    environment:
      - HOSTNAME=0.0.0.0
    networks:
      - default
      - proxy
    labels:
      - traefik.enable=true
      - traefik.docker.network=proxy
      - traefik.http.routers.marp-collab.rule=Host(`slides.example.com`)
      - traefik.http.routers.marp-collab.entrypoints=websecure
      - traefik.http.routers.marp-collab.tls.certresolver=letsencrypt
      - traefik.http.services.marp-collab.loadbalancer.server.port=8787

networks:
  proxy:
    external: true
```

Replace `proxy`, `websecure` and `letsencrypt` with the network, entry point and certificate
resolver of your Traefik setup. Keep the `default` network, because the app uses it to reach
Gotenberg. `HOSTNAME=0.0.0.0` makes the app listen on both networks.

### Optional: slow uploads

Traefik v3 allows 60 seconds to read a whole request, including its body. Large uploads over a slow
connection fail when they take longer. MarpCollab accepts uploads for up to 5 minutes, so raise the
limit to match in Traefik's static configuration:

```yaml
entryPoints:
  websecure:
    address: ":443"
    transport:
      respondingTimeouts:
        readTimeout: 300s # 0 disables the limit
```

This applies to every service on the entry point. It does not affect open WebSockets or slow
responses such as PDF exports.

## Nginx

```nginx
# In the http context, for example at the top of a file in conf.d
map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      close;
}

server {
    listen 443 ssl;
    server_name slides.example.com;

    ssl_certificate     /etc/letsencrypt/live/slides.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/slides.example.com/privkey.pem;

    client_max_body_size 200m;

    location / {
        proxy_pass http://127.0.0.1:8787;

        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;

        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;

        proxy_read_timeout 600s;
        proxy_send_timeout 600s;
    }
}
```

- **`client_max_body_size`**: Nginx rejects bodies over 1 MB by default, which blocks most uploads
  and project imports. `200m` matches the default `MAX_BODY_SIZE_MB`. Change both together.
- **`proxy_http_version`, `Upgrade` and `Connection`**: Nginx does not forward WebSocket upgrades by
  default, so realtime editing at `/api/v1/collab` cannot connect. Nginx 1.29.7 and later already
  default to HTTP/1.1, but still need both headers.
- **`proxy_read_timeout`**: By default, Nginx returns a 504 when the app sends nothing for 60
  seconds. PDF exports can take up to 3 minutes, and Git syncs and MCP requests up to 10 minutes.
- **`proxy_send_timeout`**: Limits the gap between two writes to the app, not the whole upload. It is
  set to the same value for consistency.
- **`X-Forwarded-For`**: `$remote_addr` replaces whatever the client sent. The common
  `$proxy_add_x_forwarded_for` appends to it instead, so a client that sends the header itself
  produces a chain that MarpCollab ignores unless you set `AUTH_TRUSTED_PROXIES`.

## Client IP addresses

MarpCollab uses the client IP for auth rate limits. It reads `X-Forwarded-For` and expects a single
address, which all three setups above provide when clients connect to the proxy directly. No `AUTH_*`
setting is needed in that case.

Keep the app port reachable only through your proxy. If MarpCollab can't resolve a client IP, those
requests share one rate limit per auth path.

Behind a CDN or another proxy, the header has to carry the original client address through both hops:

1. Let your proxy accept the header from the CDN's IP ranges only.

   **Caddy**, in the global options block at the top of the Caddyfile:

   ```caddyfile
   {
   	servers {
   		trusted_proxies static 203.0.113.0/24
   		trusted_proxies_strict
   	}
   }
   ```

   **Traefik**, in the static configuration:

   ```yaml
   entryPoints:
     websecure:
       forwardedHeaders:
         trustedIPs:
           - 203.0.113.0/24
   ```

   **Nginx**: use `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;` and make sure that
   only the CDN can reach Nginx.

2. The app now receives a chain such as `<client>, <CDN>`. Set `AUTH_TRUSTED_PROXIES` to the same
   ranges, so that it skips the CDN address:

   ```sh
   AUTH_TRUSTED_PROXIES=203.0.113.0/24
   ```

If your proxy provides the client address in another header, set `AUTH_IP_ADDRESS_HEADER` to its
name, for example `X-Real-IP`. Only use a header that the proxy always overwrites, because clients
can otherwise choose their own address.

## Routing by path

Forwarding the whole domain is the simplest setup. If you split routes by path or put extra
authentication in front of some of them, these must still reach MarpCollab unchanged, in addition to
the web app and the rest of `/api/*`:

| Path             | Used for                                                                    |
| ---------------- | --------------------------------------------------------------------------- |
| `/api/v1/collab` | Realtime editing over WebSocket                                             |
| `/api/v1/auth/*` | Login, OAuth callbacks and MCP authorization                                |
| `/mcp`           | [MCP endpoint](mcp.md)                                                      |
| `/.well-known/*` | OAuth discovery for MCP clients. Exclude ACME challenges if you serve them. |

MarpCollab must be served from the root of a domain or subdomain. Subpaths such as
`example.com/slides` are not supported.
