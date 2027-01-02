# marp-collab

## 0.11.0

### Minor Changes

- [#193](https://github.com/alex289/marp-collab/pull/193) [`be08d0d`](https://github.com/alex289/marp-collab/commit/be08d0dbe771f88a21bdeb5f2cfbbd90b9afc866) Thanks [@alex289](https://github.com/alex289)! - Slides now render with Marp Core v5. Draw Mermaid diagrams with a `mermaid` code fence, and emphasize code lines by adding their numbers after the language, such as `js {2,4-5}`. Code is now highlighted by Shiki and math is rendered by MathJax 4, so both look slightly different. Custom themes that style code through `.hljs-*` classes need to set `--marp-shiki-*` CSS variables instead.

- [#187](https://github.com/alex289/marp-collab/pull/187) [`935ce49`](https://github.com/alex289/marp-collab/commit/935ce49ca0e7731a21890bd759120eba6bc9717b) Thanks [@alex289](https://github.com/alex289)! - You can now split a deck between its presenters. Choose "Split between presenters" in the slide overview, select who presents and adjust how much each person should speak. Everyone gets consecutive slides based on an estimated speaking time, in which title slides count less and demos count more.

- [#189](https://github.com/alex289/marp-collab/pull/189) [`e710131`](https://github.com/alex289/marp-collab/commit/e7101310cb6441400f8f942658755000ce4674e6) Thanks [@alex289](https://github.com/alex289)! - Refined the interface across the library, editor workspace, presentation mode, dialogs, and admin panel with a consistent 4/8pt spacing scale, unified accent and elevation tokens, cleaner panel headers, and simplified visual hierarchy.

### Patch Changes

- [#196](https://github.com/alex289/marp-collab/pull/196) [`65761c5`](https://github.com/alex289/marp-collab/commit/65761c5f8c4d954f22f268d2d5b6c6151c2664a3) Thanks [@alex289](https://github.com/alex289)! - Undo in the editor now only reverses your own edits. Before, it could also remove text written by other people in the same file, or reverse more than the last slide action.

- [#191](https://github.com/alex289/marp-collab/pull/191) [`22792e1`](https://github.com/alex289/marp-collab/commit/22792e13fdfef4d3bed8e7fc941a6ee39749ecca) Thanks [@alex289](https://github.com/alex289)! - Improve backend startup logs with version, runtime mode, public URL, bound host/port, MCP endpoint and client registration mode, configured OAuth/OIDC providers, sign-up and admin policy, auth security settings, storage path and limits, database schema version, and Gotenberg URL.

- [#193](https://github.com/alex289/marp-collab/pull/193) [`be08d0d`](https://github.com/alex289/marp-collab/commit/be08d0dbe771f88a21bdeb5f2cfbbd90b9afc866) Thanks [@alex289](https://github.com/alex289)! - Rendering slides with math no longer uses more and more memory on the server and in the editor.

- [#190](https://github.com/alex289/marp-collab/pull/190) [`eac8bad`](https://github.com/alex289/marp-collab/commit/eac8bade67aa83484f96593fa0fd1883db57d99f) Thanks [@alex289](https://github.com/alex289)! - Show your profile picture or initials avatar instead of your name in the presentation library and admin sidebar footer. Click the avatar to open your Account dialog.

- [#194](https://github.com/alex289/marp-collab/pull/194) [`9f943cf`](https://github.com/alex289/marp-collab/commit/9f943cf5cfb2fb95e8d4565663abe84a739c01c8) Thanks [@alex289](https://github.com/alex289)! - Emojis in PDF exports, project covers and MCP slide previews now look like in the editor. They no longer have a broken image icon next to them.

## 0.10.0

### Minor Changes

- [#182](https://github.com/alex289/marp-collab/pull/182) [`2cfdd94`](https://github.com/alex289/marp-collab/commit/2cfdd94818d2b0552365a18eafc41f8218c7a6ce) Thanks [@alex289](https://github.com/alex289)! - Add an Account dialog, opened by clicking your name in the presentation library, that shows your storage usage, lists the browsers signed in to your account, and lists connected AI (MCP) clients. Sign out individual sessions or all others, and revoke a client to end its access immediately instead of when its token expires.

- [#183](https://github.com/alex289/marp-collab/pull/183) [`98bbf0e`](https://github.com/alex289/marp-collab/commit/98bbf0e8f141fddef0cc5d5786f3835fa5cade33) Thanks [@alex289](https://github.com/alex289)! - Add an administrator role and an admin panel at `/admin`, linked from the presentation library, to view all users, presentations and storage use, promote or demote administrators, delete users with their presentations, and transfer presentations to another owner. Set `ADMIN_EMAILS` to choose the first administrators.

- [#167](https://github.com/alex289/marp-collab/pull/167) [`300bc6d`](https://github.com/alex289/marp-collab/commit/300bc6d1441428227f07abf3dfb44e4641b7923b) Thanks [@alex289](https://github.com/alex289)! - Add Marp-aware CodeMirror enhancements: inline hover previews for images, includes, themes, and directives; `⌘/Ctrl+Click` navigation to included files, themes, and image inspection; clickable inline color swatches; slide folding at `---` dividers; active-slide dimming in focus mode; Markdown formatting shortcuts (`⌘/Ctrl+B`, `I`, `E`, `Shift+K`, `Enter`), smart URL paste, slash snippets (`/slide`, `/bg`, `/two-col`, etc.), and Marp lint checks with one-click quick fixes.

- [#179](https://github.com/alex289/marp-collab/pull/179) [`388c720`](https://github.com/alex289/marp-collab/commit/388c72000dd1b3388f5b859d5eb91f4dbe2c0bd7) Thanks [@alex289](https://github.com/alex289)! - Clean up expired sessions, verifications, and OAuth tokens when the server starts and once a day while it runs. New databases also give freed space back to the disk. Project directories without a database entry are listed in a log warning and are never deleted.

- [#176](https://github.com/alex289/marp-collab/pull/176) [`d902b39`](https://github.com/alex289/marp-collab/commit/d902b3904ec2dce23953207511d72914c16a74bb) Thanks [@alex289](https://github.com/alex289)! - The Docker image now has a built-in health check, so `docker ps` and orchestrators show whether Marp Collab is working. `/api/v1/health` returns `503` when the database is unavailable. The bundled `docker-compose.yml` also checks Gotenberg and starts Marp Collab once it is ready.

- [#165](https://github.com/alex289/marp-collab/pull/165) [`11aaa41`](https://github.com/alex289/marp-collab/commit/11aaa41ee7e3ae1f58cfcd47a2e174e918bd95c5) Thanks [@alex289](https://github.com/alex289)! - Add Quick find (Ctrl/⌘ K) to jump to slides or files from the editor, show numbered slide dividers at `---` markers, and highlight the current slide in the live preview.

- [#170](https://github.com/alex289/marp-collab/pull/170) [`2a21986`](https://github.com/alex289/marp-collab/commit/2a21986bfe41eb4cc1e91f6ed1c6a81b3519266c) Thanks [@alex289](https://github.com/alex289)! - Improve editor, live preview, library, and backend performance across the stack: faster typing and scrolling in large decks via shared CodeMirror deck scanning and viewport-scoped decorations, incremental per-slide preview DOM patching with parent-side CSS diffing, smaller route bundles with lazy CodeMirror and vendor chunk splitting, instant cached library covers with ETag revalidation, working Better Auth cookie caching, SQLite query indexes and PRAGMAs, HTTP Range support with atomic file serving, faster ZIP exports and storage scans, and incremental Git sync.

- [#164](https://github.com/alex289/marp-collab/pull/164) [`3a3b092`](https://github.com/alex289/marp-collab/commit/3a3b092d46575d09b4211497625c32605495a840) Thanks [@alex289](https://github.com/alex289)! - Browse presentations in a redesigned library, star frequently used decks, and resume the last Markdown file and position. Stars, recent presentations, sort order and layout are saved per account in this browser.

- [#178](https://github.com/alex289/marp-collab/pull/178) [`2d52f4f`](https://github.com/alex289/marp-collab/commit/2d52f4ffb899d0e7015146f692d7849794f1ddfc) Thanks [@alex289](https://github.com/alex289)! - Add a built-in online database backup: `docker compose exec marp-collab node ./bin/backup.js /app/data/backups/db.sqlite` writes a consistent snapshot without downtime. Copying `./data` while the app is running can produce a corrupt or incomplete database backup; see the new backup and restore guide.

- [#181](https://github.com/alex289/marp-collab/pull/181) [`e9008d1`](https://github.com/alex289/marp-collab/commit/e9008d168eec5ce66adb7ff7b5183a1c6d0bdf22) Thanks [@alex289](https://github.com/alex289)! - Add structured security audit logging. Entries marked `audit: true` record sign-ups, sessions, failed and rate-limited authentication, MCP consent and rejected MCP tokens, project creation, import and deletion, collaborator and Git connection changes, and collaboration connections closed after repeated access denials. They never contain credentials.

- [#180](https://github.com/alex289/marp-collab/pull/180) [`babc7b1`](https://github.com/alex289/marp-collab/commit/babc7b100fea3eafdd8e4569a508791ee1e6e1f7) Thanks [@alex289](https://github.com/alex289)! - Restrict who can create an account on a self-hosted server: `AUTH_DISABLE_SIGNUP=true` blocks all new accounts, and `AUTH_ALLOWED_EMAILS` and `AUTH_ALLOWED_EMAIL_DOMAINS` limit sign-ups to listed addresses or domains. Existing users can still sign in, and the login page explains when a sign-up was rejected.

- [#185](https://github.com/alex289/marp-collab/pull/185) [`8d7b086`](https://github.com/alex289/marp-collab/commit/8d7b086ed00a109d3d8f7b8bf67805faadd06c51) Thanks [@alex289](https://github.com/alex289)! - People without a profile picture now have the same avatar everywhere: their initials on a color based on their name, in the editor toolbar, outline, slide overview, presenter view and admin panel. Their cursor in the editor uses the same color. There are 14 colors instead of 6, so two people share one less often, and initials are easier to read.

### Patch Changes

- [#186](https://github.com/alex289/marp-collab/pull/186) [`0b6e158`](https://github.com/alex289/marp-collab/commit/0b6e158f8ac8bfd188c00ff5db12cbbc1c402f00) Thanks [@alex289](https://github.com/alex289)! - The editor uses the bundled Geist Mono font, and new presentations with the Westfälische Hochschule theme use the bundled Inter font, instead of depending on the fonts installed on your computer. In existing presentations with this theme, change `"Inter"` to `"Inter Variable"` in the `section` rule of `theme/theme.css`.

- [#168](https://github.com/alex289/marp-collab/pull/168) [`ba93975`](https://github.com/alex289/marp-collab/commit/ba93975b57755e9913e6bfe3b221e3cba97a1e1a) Thanks [@alex289](https://github.com/alex289)! - Make editing and presenting survive connection problems: an unedited deck no longer duplicates its content after a reconnect, the editor stays open with its undo history while offline, ending a presentation works while the server is unreachable, project themes stay applied when they fail to reload, and edits to other slides no longer reload the slide on screen. Uploading a new version of an existing file updates its content in open editors, creating a file never overwrites an existing one, and files with Windows line endings can be edited without misplacing text.

- [#177](https://github.com/alex289/marp-collab/pull/177) [`267bd52`](https://github.com/alex289/marp-collab/commit/267bd52c2cad0255821ad4aa4dc3e032f903bf3d) Thanks [@alex289](https://github.com/alex289)! - Stopping or restarting the server saves the latest edits before it exits. The container also stops promptly instead of waiting to be killed.

- [#173](https://github.com/alex289/marp-collab/pull/173) [`06d1c2e`](https://github.com/alex289/marp-collab/commit/06d1c2e5f3ccf4bd1ee231d7b2901dfffb66fe1d) Thanks [@alex289](https://github.com/alex289)! - Harden the default `docker-compose.yml`: the `marp-collab` container is limited to 2 GiB of memory and 256 processes, and Gotenberg runs without Linux capabilities or privilege escalation. Copy the changes to your own Compose file to use them, and raise `mem_limit` if large Git syncs or exports run out of memory.

- [#169](https://github.com/alex289/marp-collab/pull/169) [`1195086`](https://github.com/alex289/marp-collab/commit/11950865a11e2f740eefdf6740327096eaf729b6) Thanks [@alex289](https://github.com/alex289)! - Leaving during a PDF export no longer stops the server, and very long lines no longer freeze the editor or server. Formatting or changing the theme keeps other people's cursors and edits in place, slide counts and navigation follow `headingDivider`, and asset links with spaces, quotes or fragments work in previews and PDFs.

## 0.9.0

### Minor Changes

- [#155](https://github.com/alex289/marp-collab/pull/155) [`122b7fa`](https://github.com/alex289/marp-collab/commit/122b7fa4191827c58855f9eb03b4731f228e9fc8) Thanks [@alex289](https://github.com/alex289)! - Keep the project and file beside the logo, and start a slideshow with the compact Present button.

- [#140](https://github.com/alex289/marp-collab/pull/140) [`cb39cef`](https://github.com/alex289/marp-collab/commit/cb39cef27c71733a7270e37dcf82226f15ac76eb) Thanks [@alex289](https://github.com/alex289)! - Tighten request authentication.

  **Action required:** outside development, the server now refuses to start when `AUTH_SECRET` is missing, a placeholder (including the value in `backend/.env.example`) or shorter than 32 characters. If yours is already a random value of 32 or more characters, nothing changes. Otherwise, generate a new one with `openssl rand -base64 32` and set it before upgrading. Changing `AUTH_SECRET` has these effects:

  - Everyone is signed out and must sign in again.
  - The signing keys for MCP access tokens can no longer be decrypted. Delete them before restarting with `sqlite3 data/db.sqlite 'delete from jwks;'`, otherwise MCP sign-in fails. MCP clients then have to reconnect.
  - Stored Git access tokens can no longer be decrypted. Project owners must re-enter them in the project's Git settings.
  - Image links issued before the change stop working. Clients fetch new ones on reload.

  Other changes:

  - Cross-origin API writes and collab WebSocket upgrades are rejected.
  - Asset tokens are bound to the user they were issued to, and project access is re-checked on every use.
  - Signed-in users can no longer create or manage OAuth clients through the client endpoints unless dynamic registration is enabled.
  - Collab connections re-check project access once the document has loaded, and stop accepting edits as soon as access is revoked.
  - Signing out or revoking a session closes that session's collab connections. Connections of expired sessions close within a minute.
  - Collaborator search is limited to 30 queries a minute.

- [#153](https://github.com/alex289/marp-collab/pull/153) [`98e05ec`](https://github.com/alex289/marp-collab/commit/98e05ecf20353e87a29d01ccc1bd614726bbcb8c) Thanks [@alex289](https://github.com/alex289)! - Browse folders, your decks and shared presentations together. Search across the library, and connect an AI assistant from the compact toolbar.

- [#152](https://github.com/alex289/marp-collab/pull/152) [`048232e`](https://github.com/alex289/marp-collab/commit/048232e0331913a4290a9a06bf3ef6f6cc9c6f1a) Thanks [@alex289](https://github.com/alex289)! - See the first slide of owned and shared presentations in the grid. Cards still open when a preview is unavailable. Cached covers survive restarts and stay out of project files and exports.

### Patch Changes

- [#141](https://github.com/alex289/marp-collab/pull/141) [`f4986a1`](https://github.com/alex289/marp-collab/commit/f4986a17a63b68033a4b169f035fb23f231a10a0) Thanks [@alex289](https://github.com/alex289)! - Harden live documents and presence.

  - Document names and file paths that alias another file (`a.md/`, `dir//a.md`) are rejected or normalized, and `.yjs` state files can no longer be addressed as project files.
  - Document files are written atomically and flushed under the document save lock, so concurrent saves cannot corrupt them. Files with long names still save.
  - Presence data is rewritten from the session: names and avatars come from the signed-in user, colors are restricted, timestamps are clamped, and connections can no longer overwrite other clients' presence, including after a reconnect.
  - Presentation windows ignore far-future timestamps, which could freeze a presentation, and keep syncing when a computer's clock is a few minutes off.
  - Read-only collaborators follow presentations but no longer drive them, and slide, zoom and laser values are kept in displayable ranges.
  - Malformed editor cursors are dropped instead of turning off remote cursors for everyone.
  - The presence document is read-only.
  - Deleting a project closes its open documents.
  - Files with `%` in their names can be opened again.

- [#139](https://github.com/alex289/marp-collab/pull/139) [`74b857c`](https://github.com/alex289/marp-collab/commit/74b857c4440b274426532b2691976cfb783b54e0) Thanks [@alex289](https://github.com/alex289)! - Fix the editor reconnecting every second after a Git sync and losing the edits made meanwhile. Retries now reconnect the socket instead of detaching and reattaching the provider.

- [#146](https://github.com/alex289/marp-collab/pull/146) [`1638361`](https://github.com/alex289/marp-collab/commit/16383617ccff88ce08c9688f5263c18c0514ecd0) Thanks [@alex289](https://github.com/alex289)! - Send a Content-Security-Policy with the app so only the app's own scripts can run, as a second line of defense against injected markup.

- [#145](https://github.com/alex289/marp-collab/pull/145) [`aeaa91b`](https://github.com/alex289/marp-collab/commit/aeaa91b2aa151f353901ef526c5ae10b607ceb67) Thanks [@alex289](https://github.com/alex289)! - Update transitive dependencies with published security advisories (cross-spawn, fast-uri, brace-expansion, terser, serialize-javascript, minimatch, glob).

- [#147](https://github.com/alex289/marp-collab/pull/147) [`de527fa`](https://github.com/alex289/marp-collab/commit/de527fa32de9afae654e0d86742a38addf47e009) Thanks [@alex289](https://github.com/alex289)! - Keep each backend log entry on its own line and stop rejected collaboration connections from filling the logs.

- [#144](https://github.com/alex289/marp-collab/pull/144) [`e93d34c`](https://github.com/alex289/marp-collab/commit/e93d34c577d9b10b738dd8b44c52e92de4794cf8) Thanks [@alex289](https://github.com/alex289)! - Check live edits before applying them.

  - Live documents accept only plain text. Updates that depend on changes the server does not have are refused, and the client resyncs without losing its edits.
  - The text size and edit history of a live document are capped. Once a project or its owner is at the storage limit, live edits that add text are refused; deleting text still works. A document at its edit history cap accepts only deletions, and stays that way until the file is recreated.
  - Each user can have at most 20 live documents open at once (an editor tab uses two).
  - When the server refuses an edit, the editor says why and reloads the document; the refused change is discarded.
  - The editor stays read-only until it has synced with the server, and undo and redo do nothing while it is read-only.

- [#151](https://github.com/alex289/marp-collab/pull/151) [`1b16e37`](https://github.com/alex289/marp-collab/commit/1b16e3798fa0b3b6f99e1e2a4a87295b4caeb481) Thanks [@alex289](https://github.com/alex289)! - Include `offline_access` in the MCP OAuth Protected Resource Metadata (`/.well-known/oauth-protected-resource` and `/.well-known/oauth-protected-resource/mcp`) `scopes_supported` list so MCP clients that read scopes from Protected Resource Metadata instead of `WWW-Authenticate` request and receive rotating refresh tokens instead of expiring after one hour.

- [#150](https://github.com/alex289/marp-collab/pull/150) [`51f085b`](https://github.com/alex289/marp-collab/commit/51f085b77e4f8bf6605f25987d2828e50eb9ba13) Thanks [@alex289](https://github.com/alex289)! - Keep MCP clients signed in across access-token expirations by advertising `offline_access` in the `WWW-Authenticate` challenge (including write step-up challenges), migrating existing MCP OAuth clients to allow `offline_access`, and keeping a 30-second refresh-token rotation replay window so retried or concurrent refreshes do not revoke the connection. Existing MCP connections need one more sign-in after upgrading to receive a refresh token; connections granted `offline_access` remain signed in even after signing out of the MarpCollab web app until they expire or are revoked.

- [#138](https://github.com/alex289/marp-collab/pull/138) [`fa78b2f`](https://github.com/alex289/marp-collab/commit/fa78b2f320770da19c50eff8a40e236853ad5bc0) Thanks [@alex289](https://github.com/alex289)! - Use readable text for backend logs in Docker and local runs, with color in supported terminals.

- [#137](https://github.com/alex289/marp-collab/pull/137) [`b560a6f`](https://github.com/alex289/marp-collab/commit/b560a6f39eb9437f223386785944c05d7cec6adf) Thanks [@alex289](https://github.com/alex289)! - Fix unreliable slide synchronization between the presenter view and clean screen window: sync same-device presentation windows directly via `BroadcastChannel` so slide changes, blanking, live demos, zoom, and laser pointer updates stay instant even if the WebSocket drops, keep collaboration WebSockets alive with server-side ping/pong heartbeats, fix reconnect close-message queuing and awareness clock recovery, and stop redundant zoom/laser frame reports from echoing stale presentation state.

- [#142](https://github.com/alex289/marp-collab/pull/142) [`0d95dd2`](https://github.com/alex289/marp-collab/commit/0d95dd22732ed88876a4819bc117d5b3b230f731) Thanks [@alex289](https://github.com/alex289)! - Harden slide rendering and exports.

  - Theme CSS and `@import`/`@include` parsing no longer backtracks catastrophically on crafted input.
  - The slide frame only hands its message port to our own frame (nonce handshake), and links in slides open in a new tab instead of replacing the preview.
  - Marp render errors are escaped before they are shown in the preview.
  - Gotenberg renders are bounded: 2 at a time, one per user, 256 MiB of assets, a 120 s render timeout and a 15 minute download limit. PDF exports and visual previews return "busy" when the server or the user is at capacity, and the PDF export shows that reason. Decks whose assets exceed the limit fail with a clear error instead of rendering without them.
  - Rendered math is limited to the markup MathJax and KaTeX produce (anything else shows the TeX source instead), links in math only keep http(s), mailto and in-page targets, and http(s) math links open like other slide links.
  - The development Gotenberg service denies private IPs, as in production.
  - Large project zip exports no longer hang.
  - `shadcn` moved to devDependencies; it is a build-time tool.

- [#143](https://github.com/alex289/marp-collab/pull/143) [`128f008`](https://github.com/alex289/marp-collab/commit/128f008f06dda728756bd77f2cab69216e705c5f) Thanks [@alex289](https://github.com/alex289)! - Bound request sizes, storage and Git operations.

  **Operators:**

  - `MAX_BODY_SIZE_MB` now applies only to file uploads and project imports. Other requests are limited to 1 MB, and MCP requests to 4 MB. WebSocket messages are capped at 16 MiB.
  - The new `MAX_USER_STORAGE_MB` (default 5120) limits each user's storage across the projects they own. Saved collaboration state (`.yjs` files) counts toward it.
  - File uploads and project imports must be sent with a `Content-Length` header; chunked requests get 411. Browsers already do this. A reverse proxy that re-chunks request bodies needs request buffering turned on.

  **Users:**

  - Uploads, imports and new files and folders count toward the per-project limit of 5,000 entries and 1 GB, and toward the owner's storage quota.
  - Markdown and CSS files are limited to 10 MB.
  - Once a project or its owner is at the storage limit, edits that add text (search and replace, MCP edits) and Git pulls that add data are refused. Deleting text still works.
  - Zip imports stream to disk and reject extreme compression ratios. Only one import runs at a time per user, two overall.
  - Git operations are limited to 3 at a time, 2 per user. Oversized pulls are cleaned up instead of filling the disk.
  - Imports and Git syncs return "busy" when the server is at capacity.
  - Replace all no longer builds a preview for every match.

- [#135](https://github.com/alex289/marp-collab/pull/135) [`f1ae9ca`](https://github.com/alex289/marp-collab/commit/f1ae9ca2920a40193183c5d55b6a603500079512) Thanks [@alex289](https://github.com/alex289)! - Polish the interface across overview, editor, presenter view, and dialogs: improve dark-mode primary button contrast, remove decorative gradients and glow blurs from the AI assistant callout and presenter cards, align sidebar and preview headers, unify copy casing and date formatting, add tabular figures to numeric readouts, and replace broad `transition-all` / layout-property transitions with explicit transitions.

## 0.8.0

### Minor Changes

- [#133](https://github.com/alex289/marp-collab/pull/133) [`606d697`](https://github.com/alex289/marp-collab/commit/606d697b61ef92264c77b49f73fb30dab5cda76a) Thanks [@alex289](https://github.com/alex289)! - Include the presentation name in default Git sync commit messages (`Sync project files: <name>`) so commits from multiple presentations synced to the same repository are easier to distinguish.

### Patch Changes

- [#132](https://github.com/alex289/marp-collab/pull/132) [`de66b7c`](https://github.com/alex289/marp-collab/commit/de66b7c33784bc1bfc096ba803e31d95013a0f93) Thanks [@alex289](https://github.com/alex289)! - Prevent the `Git sync finished. You're reconnected.` toast from appearing on top of Git push/pull error, warning, or result notifications triggered from the current tab.

## 0.7.0

### Minor Changes

- [#129](https://github.com/alex289/marp-collab/pull/129) [`26cc631`](https://github.com/alex289/marp-collab/commit/26cc6315cf96b91e4e54eaed53c4d52150736ba5) Thanks [@alex289](https://github.com/alex289)! - Show presenter badges in the Outline and Slides sidebar panels for slides with `<!-- presenter: Name -->` comments. Matching project collaborators display their avatar image, while other presenters get a colored initials badge with a tooltip showing the full presenter name.

- [#121](https://github.com/alex289/marp-collab/pull/121) [`9332667`](https://github.com/alex289/marp-collab/commit/9332667cc3dfda69a89e9c285dfbe9931a4172d7) Thanks [@alex289](https://github.com/alex289)! - Organize your own presentations in folders and subfolders on the dashboard. Drag presentations into folders or to a breadcrumb, or use the Move dialog. Create or import presentations directly in a folder and find them from the dashboard search. Deleting a folder without subfolders returns its presentations to the parent location.

- [#118](https://github.com/alex289/marp-collab/pull/118) [`f536cc9`](https://github.com/alex289/marp-collab/commit/f536cc91e4115f0d0b2a299722921710493eec07) Thanks [@alex289](https://github.com/alex289)! - Play slide transitions in presentation and viewer mode. The `transition` directive works as in Marp CLI: the 33 built-in transitions (e.g. `transition: fade 1s`), custom transitions from project themes via `marp-transition-<name>` keyframes, backward-specific keyframes, `--marp-transition-duration` and `--marp-transition-direction`. Viewers who prefer reduced motion get a plain crossfade.

### Patch Changes

- [#122](https://github.com/alex289/marp-collab/pull/122) [`5737d6f`](https://github.com/alex289/marp-collab/commit/5737d6faa960426cb67c9062d91e72d397eaa1bf) Thanks [@alex289](https://github.com/alex289)! - Reduce Docker image size with Google's Distroless Node.js runtime and a Chromium-only Gotenberg sidecar. The app container runs as UID 1000 with root-owned application files and contains no shell or package manager. Update the Gotenberg image tag in existing Compose deployments to `gotenberg/gotenberg:9.4.0-chromium` to get the smaller renderer for PDF export and MCP slide previews.

## 0.6.0

### Minor Changes

- [#113](https://github.com/alex289/marp-collab/pull/113) [`102f61e`](https://github.com/alex289/marp-collab/commit/102f61eedcc13c042227eada3779c85c9b5e7db7) Thanks [@alex289](https://github.com/alex289)! - Find people by name or email in Manage Collaboration and select a match to add them to a presentation.

- [#116](https://github.com/alex289/marp-collab/pull/116) [`6780255`](https://github.com/alex289/marp-collab/commit/6780255f647c4573358eea89a4a5f6918c180c76) Thanks [@alex289](https://github.com/alex289)! - Upgrade the workspace Search panel to search and replace across all Markdown and CSS files in a project, with match-case filtering, highlighted match previews, per-file or project-wide replace, and click-to-jump navigation across files.

- [#106](https://github.com/alex289/marp-collab/pull/106) [`a3b32fe`](https://github.com/alex289/marp-collab/commit/a3b32fe1dd3b76436ca53c3b1e22a4c7b92aa08f) Thanks [@alex289](https://github.com/alex289)! - Share a browser tab or app window directly to the fullscreen audience view during live demos. Use L to return to the slides from the presenter, audience, or floating controls, and F to toggle fullscreen from the presenter.

- [#112](https://github.com/alex289/marp-collab/pull/112) [`d3f3d8b`](https://github.com/alex289/marp-collab/commit/d3f3d8bb004d3432c81abb39090d701bb74bdac8) Thanks [@alex289](https://github.com/alex289)! - Let MCP clients manage project files and folders, edit CSS themes, upload assets, check references, and verify that Markdown decks render.

- [#117](https://github.com/alex289/marp-collab/pull/117) [`101331a`](https://github.com/alex289/marp-collab/commit/101331ad90a48f59a008a329405e1050e3525d4f) Thanks [@alex289](https://github.com/alex289)! - Let MCP clients create, rename, and delete owned presentation projects, and return ownership, Git connection status, and timestamps from `list_projects`.

- [#115](https://github.com/alex289/marp-collab/pull/115) [`cc54a01`](https://github.com/alex289/marp-collab/commit/cc54a01ab8edd14e99f324be44155d421ff57365) Thanks [@alex289](https://github.com/alex289)! - Add visual slide previews to the MCP `preview_presentation` tool so AI assistants can request Chromium-rendered slide images (`png`, `jpeg`, or `webp`) via Gotenberg to inspect layout, spacing, and styling.

- [#109](https://github.com/alex289/marp-collab/pull/109) [`2c65b71`](https://github.com/alex289/marp-collab/commit/2c65b7105adb58ac5f9c570208d566c828d61743) Thanks [@alex289](https://github.com/alex289)! - The sign-in page marks the most recently used provider with a **Last used** badge. A browser cookie remembers the provider for 30 days, including after sign-out.

### Patch Changes

- [#114](https://github.com/alex289/marp-collab/pull/114) [`84434fc`](https://github.com/alex289/marp-collab/commit/84434fc2686d5dc0176858f5a944080a85528762) Thanks [@alex289](https://github.com/alex289)! - Remove the backend startup warning about Node Web Storage and the client-IP warning caused by MCP fetching its own signing keys. Self-hosted deployments can now configure the trusted client IP header and proxy hops for auth rate limits.

## 0.5.0

### Minor Changes

- [#105](https://github.com/alex289/marp-collab/pull/105) [`6b6054d`](https://github.com/alex289/marp-collab/commit/6b6054dae471526c8330ca5d9ed49a79792adaab) Thanks [@alex289](https://github.com/alex289)! - Make hidden features easier to find. A new "Connect AI" dialog, linked from the presentation list and the editor settings, explains how to connect Claude Code, Codex or other MCP clients. Press `?` or use the help button in the navbar or presenter view to see all keyboard shortcuts and deck syntax tips. In HTML comments the editor now suggests `@include`, `presenter` and `demo`, completes Markdown files after `@include:`, and no longer buries Marp directives under a list of HTML tags.

- [#102](https://github.com/alex289/marp-collab/pull/102) [`1f74239`](https://github.com/alex289/marp-collab/commit/1f7423964bc79f16a7ac66ab9122af01ad0cb304) Thanks [@alex289](https://github.com/alex289)! - Add, duplicate, and delete slides from thumbnails, select slides to reorder or delete them together, and organize decks into movable named sections.

### Patch Changes

- [#103](https://github.com/alex289/marp-collab/pull/103) [`88907d1`](https://github.com/alex289/marp-collab/commit/88907d104b0ec74424ffc2a3a19aaeec959acb21) Thanks [@dasultras](https://github.com/dasultras)! - Load project theme fonts in the editor session so they render in sandboxed slides behind authentication proxies.

## 0.4.0

### Minor Changes

- [#100](https://github.com/alex289/marp-collab/pull/100) [`3d464ef`](https://github.com/alex289/marp-collab/commit/3d464ef7611055457dbebda893b4d8383a540ee5) Thanks [@alex289](https://github.com/alex289)! - Let AI assistants pull from and push to a project's connected Git repository over MCP, with their own one-line commit messages and conflict resolution per path.

- [#96](https://github.com/alex289/marp-collab/pull/96) [`d996ace`](https://github.com/alex289/marp-collab/commit/d996ace1533a110cab67ae150c8dd6da73866077) Thanks [@alex289](https://github.com/alex289)! - Add a live demo mode to presentations. Press D or use the Live demo button to pause the deck for a demo: audience windows show a demo screen and leave fullscreen, and Chrome and Edge show floating controls with the demo timer, speaker notes and a way back to the presentation. Slides marked with `<!-- demo: Title -->` are highlighted in the presenter view.

- [#93](https://github.com/alex289/marp-collab/pull/93) [`bb539a4`](https://github.com/alex289/marp-collab/commit/bb539a44a28fb09f623289ceec5a21c7b66837c6) Thanks [@alex289](https://github.com/alex289)! - Automatically start sign-in when only one OIDC provider is configured. Keep manual sign-in after logout or authentication errors, and retain the provider chooser when multiple providers are available.

- [#97](https://github.com/alex289/marp-collab/pull/97) [`0fc884b`](https://github.com/alex289/marp-collab/commit/0fc884be06ececeae9aaa64214bc009f21fddc00) Thanks [@alex289](https://github.com/alex289)! - Support Tailwind CSS utilities in presentations. Decks opt in with the `tailwind: true` directive; utilities for the classes they use apply in the preview, presentation mode and PDF export, and the editor completes Tailwind classes and variants.

### Patch Changes

- [#97](https://github.com/alex289/marp-collab/pull/97) [`acf174d`](https://github.com/alex289/marp-collab/commit/acf174d37361e31419d5d84c728057209f25d7a1) Thanks [@alex289](https://github.com/alex289)! - Harden the PDF export: a Content-Security-Policy keeps the PDF renderer from fetching remote URLs referenced by deck or theme CSS (for example through `image-set()` or inline `<style>`), and CSS URL rewriting no longer slows down quadratically on malformed input.

## 0.3.0

### Minor Changes

- [#89](https://github.com/alex289/marp-collab/pull/89) [`19075f8`](https://github.com/alex289/marp-collab/commit/19075f8b4e2096ac8cb2d9567c48c3c1511adf58) Thanks [@alex289](https://github.com/alex289)! - Upgrade Gotenberg to 9

- [#85](https://github.com/alex289/marp-collab/pull/85) [`9b8f611`](https://github.com/alex289/marp-collab/commit/9b8f6111d267f7f642e49162cf008cb57c6b0276) Thanks [@alex289](https://github.com/alex289)! - Add project Git synchronization

- [#43](https://github.com/alex289/marp-collab/pull/43) [`16e5b82`](https://github.com/alex289/marp-collab/commit/16e5b824546a75d0abde2e3944ad9ec1d1e9d079) Thanks [@alex289](https://github.com/alex289)! - Support nested project Markdown includes in previews, slide navigation and PDF export, with automatic refresh and bounded expansion.

- [#92](https://github.com/alex289/marp-collab/pull/92) [`e33a4ce`](https://github.com/alex289/marp-collab/commit/e33a4ce2181acf9a8f389f4e7ba6bfd520c4105a) Thanks [@alex289](https://github.com/alex289)! - Add an MCP server so AI assistants can list, read, create and edit presentations after OAuth login and consent, with edits synchronized to open editors.

### Patch Changes

- [#88](https://github.com/alex289/marp-collab/pull/88) [`ad28838`](https://github.com/alex289/marp-collab/commit/ad28838faafa30aec33a68822789e6fdd6418d5d) Thanks [@dependabot](https://github.com/apps/dependabot)! - Update dependencies and tooling, and migrate OAuth login to Better Auth 1.7. OAuth providers must use `/api/v1/auth/callback/<n>` as the redirect URI in place of `/api/v1/auth/oauth2/callback/<n>`.

  Migrate PDF export to Gotenberg 9. Custom deployments must upgrade the PDF service alongside the app.

## 0.2.0

### Minor Changes

- [#73](https://github.com/alex289/marp-collab/pull/73) [`a08b3d9`](https://github.com/alex289/marp-collab/commit/a08b3d92a17b05d2292a04cc768e88dd65d3c6b1) Thanks [@alex289](https://github.com/alex289)! - Autocompletion for paths, css and marp directives

- [#67](https://github.com/alex289/marp-collab/pull/67) [`2a39a4f`](https://github.com/alex289/marp-collab/commit/2a39a4f8111f2cabb9ebe8b076088e538563b294) Thanks [@alex289](https://github.com/alex289)! - Show project name in tab title

- [#67](https://github.com/alex289/marp-collab/pull/67) [`2a39a4f`](https://github.com/alex289/marp-collab/commit/2a39a4f8111f2cabb9ebe8b076088e538563b294) Thanks [@alex289](https://github.com/alex289)! - Remove editor header and move actions into bottom toolbar

- [#72](https://github.com/alex289/marp-collab/pull/72) [`a982329`](https://github.com/alex289/marp-collab/commit/a982329b45fa397644ae3de199068823af277716) Thanks [@alex289](https://github.com/alex289)! - Display presentator in presentation mode

- [#71](https://github.com/alex289/marp-collab/pull/71) [`d8d4a4b`](https://github.com/alex289/marp-collab/commit/d8d4a4ba8ddf4dbeeede8eb922c9e76d71b38a9b) Thanks [@alex289](https://github.com/alex289)! - Drop images directly in the editor

- [#74](https://github.com/alex289/marp-collab/pull/74) [`c19b0e5`](https://github.com/alex289/marp-collab/commit/c19b0e5fa40e04c8d2ed3df32d1fa16acc3e0692) Thanks [@alex289](https://github.com/alex289)! - Detect missing files and display a warning

- [#70](https://github.com/alex289/marp-collab/pull/70) [`0e58ba8`](https://github.com/alex289/marp-collab/commit/0e58ba89b3c383defcff7ad40dc95fa4317a66bc) Thanks [@timokoessler](https://github.com/timokoessler)! - Add basic markdown and css formatting with prettier

- [#68](https://github.com/alex289/marp-collab/pull/68) [`d389870`](https://github.com/alex289/marp-collab/commit/d389870f2da512d6f1dd86c6c52fb04680064618) Thanks [@alex289](https://github.com/alex289)! - Add project table view

- [#67](https://github.com/alex289/marp-collab/pull/67) [`2a39a4f`](https://github.com/alex289/marp-collab/commit/2a39a4f8111f2cabb9ebe8b076088e538563b294) Thanks [@alex289](https://github.com/alex289)! - Add version and link to release to main page

- [#68](https://github.com/alex289/marp-collab/pull/68) [`cb78522`](https://github.com/alex289/marp-collab/commit/cb785224f0a5a7a8dcf4b71d8546c091dea65ed1) Thanks [@alex289](https://github.com/alex289)! - Add project search and sort

- [#75](https://github.com/alex289/marp-collab/pull/75) [`85fb43a`](https://github.com/alex289/marp-collab/commit/85fb43affffe7fba99a972b9b776d26ab462439c) Thanks [@alex289](https://github.com/alex289)! - Allow pasting images into the editor

### Patch Changes

- [#84](https://github.com/alex289/marp-collab/pull/84) [`a8b7279`](https://github.com/alex289/marp-collab/commit/a8b7279b28f16c39b2caf1017dfa274f677b55b4) Thanks [@alex289](https://github.com/alex289)! - Fix sqlite creation error with docker

- [#80](https://github.com/alex289/marp-collab/pull/80) [`8bc8add`](https://github.com/alex289/marp-collab/commit/8bc8add3fd65d6ac2b4c8b66a284275106896a20) Thanks [@timokoessler](https://github.com/timokoessler)! - Add new logo

- [#83](https://github.com/alex289/marp-collab/pull/83) [`b6a9c88`](https://github.com/alex289/marp-collab/commit/b6a9c8804734863894b18f69316c5558f81e92b7) Thanks [@alex289](https://github.com/alex289)! - Fix responsive ui for tablet screen sizes

## 0.1.0

### Minor Changes

- [#62](https://github.com/alex289/marp-collab/pull/62) [`c0c82cb`](https://github.com/alex289/marp-collab/commit/c0c82cb2cd8be6a08938a20915af343a91ce6663) Thanks [@alex289](https://github.com/alex289)! - Initial release
