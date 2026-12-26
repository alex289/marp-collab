# MarpCollab

Realtime collaborative editor for Marp presentations. pnpm workspace on Node >= 24.

- `backend/`: Hono API, Hocuspocus/Yjs collaboration, Better Auth, SQLite, MCP server
- `frontend/`: React, Vite, TanStack Router, CodeMirror, Tailwind, SWR
- `shared/`: code used by both, imported by relative path (not a workspace package)
- `e2e/`: Playwright tests
- `docs/`: user and operator docs. Update them when behavior or configuration changes.

## Commands

Run from the repo root.

```sh
pnpm dev                                          # needs backend/.env, see backend/.env.example
node --test backend/src/path/to/file.test.ts      # one unit test file, also works for frontend/
pnpm --filter e2e test tests/main.test.ts -g "name" # one e2e test; builds and starts Docker
pnpm typecheck && pnpm lint && pnpm format:check && pnpm test && pnpm build # what CI runs, plus e2e
pnpm format
```

While iterating, run only the affected tests. Run the CI commands once before finishing.

## Code style

- ESM TypeScript that Node runs directly: include the `.ts` extension in relative imports, and avoid syntax that needs compiling, such as enums and parameter properties.
- Frontend modules covered by unit tests must not import through the `@/` alias at runtime, because Node can't resolve it.
- `frontend/src/components/ui/` is shadcn on Base UI, not Radix: compose with the `render` prop, not `asChild`.
- Kebab-case file names. Unit tests sit next to the code as `*.test.ts`.
- Lint rejects `console`, `TODO`/`FIXME` comments, `.then()` chains and `if` without braces. Log with `backend/src/helpers/logger.ts`.
- Comment only what the code can't say: a non-obvious reason, an external constraint, or an invariant that is easy to break. One or two lines, no narration of the change or its history. Remove comments that no longer help.

## Invariants

- **Access:** `backend/src/projects/access-policy.ts` decides who can access a project. REST routes use the `requireProject*` middleware; MCP tools and collab connections must enforce the same rules.
- **File content:** each editable file is stored as text plus a `.yjs` state file, and the Yjs state wins on load. Never write only the text file. Read and write through `backend/src/projects/project-content.ts` and `backend/src/collab/document-content.ts`, which include live edits.
- **Project writes:** hold write admission from `backend/src/projects/project-operations.ts` (`withProjectWrite`, or `requireProjectWriteAccess` in routes) so writes can't race a Git sync.
- **File tree changes** must call `broadcastFilesChanged`, or open clients show stale files.
- **REST and MCP** expose the same operations. Put shared logic in `backend/src/projects/`, not in a route or tool.
- **Migrations** in `backend/src/db/migrations/` are applied by position. Append new ones to `index.ts`; never edit, reorder or remove existing ones.
- **Security-sensitive changes** (auth, access checks, uploads, `backend/src/helpers/file-allowlist.ts`) need tests, and security-relevant events go through `backend/src/helpers/audit-log.ts`.
- Unit tests that touch the database or storage must set `DATA_PATH` to a temp directory before dynamically importing backend modules.

Never edit `frontend/src/routeTree.gen.ts`; the Vite plugin generates it from `frontend/src/routes/`.

## Commits and pull requests

- Conventional Commits with a capitalized, imperative subject: `feat(backend): Add session list`.
- User- or operator-facing changes need a changeset in `.changeset/` for the `marp-collab` package, written for the people who will notice the change.
- New environment variables also go in `backend/.env.example` and `docs/configuration.md` or `docs/authentication.md`.
- Include screenshots in PRs with visible UI changes.
