# <div align="center"><img src="https://raw.githubusercontent.com/alex289/marp-collab/refs/heads/main/frontend/public/pwa-192x192.png" width="100"/> <br>MarpCollab</div>

<div align="center">
Realtime collaborative editor for <a href="https://marp.app/">Marp</a> presentations<br><br>

<a href="https://github.com/alex289/marp-collab/releases"><picture><source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/github/alex289/marp-collab/release.svg?logo=github&mode=dark&size=sm&variant=outline"><img alt="GitHub Release" src="https://shieldcn.dev/github/alex289/marp-collab/release.svg?logo=github&logoColor=%23181717&mode=light&size=sm&variant=outline"></picture></a>
<a href="https://github.com/alex289/marp-collab/issues"><picture><source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/github/alex289/marp-collab/issues.svg?logo=github&mode=dark&size=sm&variant=outline"><img alt="GitHub Issues" src="https://shieldcn.dev/github/alex289/marp-collab/issues.svg?logo=github&logoColor=%23181717&mode=light&size=sm&variant=outline"></picture></a>
<a href="https://github.com/alex289/marp-collab/blob/main/LICENSE"><picture><source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/github/alex289/marp-collab/license.svg?logo=opensourceinitiative&logoColor=%233da639&mode=dark&size=sm&variant=outline"><img alt="License" src="https://shieldcn.dev/github/alex289/marp-collab/license.svg?logo=opensourceinitiative&logoColor=%233da639&mode=light&size=sm&variant=outline"></picture></a>

<img src="https://raw.githubusercontent.com/alex289/marp-collab/refs/heads/main/.github/demo.png" alt="MarpCollab editor with file tree, Markdown source and live slide preview" width="800"/>
</div>

## Features

- Edit Markdown slides together with live preview
- Present with speaker notes, a timer, synced audience windows and [live demos](docs/live-demos.md)
- Add [Mermaid diagrams, highlighted code and math](docs/diagrams-code-math.md) to slides
- Style slides with custom themes, [Tailwind CSS](docs/tailwind.md) and [transitions](docs/slide-transitions.md)
- Reuse slides across decks with [Markdown includes](docs/markdown-includes.md)
- Sync projects with Git and export to PDF
- Let AI assistants edit decks [via MCP](docs/mcp.md)

## Getting started

You need Docker with the Compose plugin and an OAuth provider to log in with.

```sh
mkdir marp-collab && cd marp-collab
curl -O https://raw.githubusercontent.com/alex289/marp-collab/refs/heads/main/docker-compose.yml
# Create a .env file, see the installation guide
docker compose up -d
```

The [installation guide](docs/installation.md) covers the `.env` file, public access and updates.

## Documentation

- [Configuration](docs/configuration.md)
- [Authentication](docs/authentication.md)
- [Reverse proxy](docs/reverse-proxy.md)
- [Backup and restore](docs/backups.md)
- [All documentation](docs/README.md)

## Contributing

Contributions are welcome! See the [contribution guide](CONTRIBUTING.md) to get started.
