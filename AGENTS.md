# AGENTS.md

Notes for AI coding agents (and humans) working on this repo.

## What this is

KRSZ Mail is an invite-only webmail for `krsz.in` running entirely on the
Cloudflare free stack (Workers + D1 + R2 + KV + Email Routing). External
outbound goes via Resend; intra-domain delivery is in-Worker.

The codebase is SvelteKit (TypeScript) + plain ESM `.js` files for the parts
the Vite plugin concatenates into the Worker bundle. See the **Plain-JS
boundary** section below.

## Key commands

```bash
pnpm install
pnpm exec vite build                 # builds + injects email/scheduled handlers
pnpm dlx wrangler@4.112.0 deploy     # 4.111.0 hits error 10013 on assets upload
pnpm dlx wrangler@4.112.0 d1 migrations apply cf-webmail-db --remote
pnpm run check                       # svelte-check; pre-existing errors OK (see below)
```

Production URL: `https://cf-webmail.kurashizu123.workers.dev`
Custom domain: `krsz.in` (zone `409d8fcbeeaaf3ee7b4be2f8f626b440`)
Live D1: `357038c4-8c0d-4dc3-9a29-97c2c9ad1f4f`
KV `SESSIONS`: `757683a8bedf4c53bd20854f6e0f27bb`
R2: `cf-webmail-mail`

## Layout

```
src/
├── app.d.ts, app.html, env.d.ts
├── hooks.server.ts                  # JWT auth, locale detection, disabled-account check
├── routes/
│   ├── +layout.svelte               # Root shell (theme + navigation progress bar)
│   ├── +layout.server.ts            # Returns locale for SSR
│   ├── +page.svelte                 # Landing
│   ├── (auth)/{login,register}/
│   ├── (mail)/
│   │   ├── inbox/                   # Auto-refresh + storage banner
│   │   ├── [folder]/                # Generic folder + storage banner
│   │   ├── [folder]/[id]/           # Message detail
│   │   ├── compose/                 # Composer + quota projection
│   │   ├── search/                  # Search with filters
│   │   ├── settings/                # Profile / password / storage card
│   │   ├── api-docs/                # API reference (HTML)
│   │   └── admin/users/             # Admin console + quota editor
│   └── api/
│       ├── health/
│       ├── storage/                 # GET quota snapshot (self)
│       ├── docs/                    # GET API catalog as JSON
│       ├── invites/
│       ├── admin/users/             # Admin CRUD + set_quota
│       ├── trash/                   # Empty Trash + reconcile
│       └── messages/{send,bulk,[id]/...}/
└── lib/
    ├── components/{AuthShell,LanguagePicker,Pager,ThemeToggle,Toast}.svelte
    ├── i18n/                        # Hand-rolled i18n — see "Internationalization" below
    │   ├── locale.ts, index.ts, README.md
    │   └── messages/{en,zh-CN,zh-TW,ja,ko}.ts
    ├── format.ts, types.ts
    ├── styles/{theme,global}.css
    └── server/
        ├── auth/session.js
        ├── crypto/kdf.js
        ├── cron/maintenance.js      # Trash retention + storage reconciliation
        ├── db/{queries.js,storage.js}
        ├── mail/{inbound.js,outbound.js,email-routing.js}
        └── api-docs/spec.ts                  # Single source of truth for /api/docs + /api-docs

migrations/0001_init.sql
migrations/0002_storage_quota.sql   # quota_bytes, quota_messages, storage_used_bytes
migrations/0008_sessions_and_oauth.sql  # D1 sessions + OAuth tables for /mcp
migrations/0009_query_cost.sql      # trigger-kept counters + FTS5 search (see D1 query cost)
vite.config.ts                       # Injects email() + scheduled() handlers
wrangler.jsonc                       # Bindings + cron "0 3 * * *"
```

## UI conventions (Material 3)

- Tokens live in `src/lib/styles/theme.css` (`--md-*`, seed teal). Each colour
  is declared once with `light-dark()`; never hard-code colours in components.
  The only exceptions are places CSS variables can't reach: the email body
  iframe, the offline page in `static/sw.js`, `theme-color` metas and the
  manifest.
- The landing page is dark only (no theme toggle). Login/register keep a dark
  backdrop in both themes; only their card follows the theme.
- Theme preference (system / light / dark) is the `krsz-theme` cookie, stamped
  on `<html data-theme>` by `hooks.server.ts` (`src/lib/theme.ts`).
- Use the global classes in `global.css` (`.btn*`, `.icon-btn`, `.field`,
  `.card`, `.alert`, `.badge`, `.avatar`, `.list-toolbar`) before writing new
  ones. Icons go through `Icon.svelte`; add glyph paths to `icons.ts`.
  Confirmations use `confirmDialog()` from `$lib/confirm`, not `confirm()`.
- Every page in the mail panel has the same frame: `section.mail-page` >
  `.list-toolbar` (title, back arrow on sub-pages, actions) > `.page-body`
  (24px gutter, full width). Don't add per-page `max-width` or big headings.
- Layout has three widths: drawer (≥1100px), rail (761–1099px), bottom bar +
  FAB (≤760px, document scrolls). Keep safe-area insets when touching fixed
  elements — the app is installed as a PWA.
- Keyboard shortcuts find elements by `data-action`, `a.back` and `.main`.

## Plain-JS boundary

`src/lib/server/mail/inbound.js`, `src/lib/server/mail/outbound.js`,
`src/lib/server/db/queries.js`, `src/lib/server/db/storage.js`,
`src/lib/server/cron/maintenance.js` must stay **plain ESM JavaScript**:

- No TypeScript syntax (no type annotations, no `as`, no `interface`).
- `import` paths stay relative (`./queries.js`, `../db/storage.js`).
- They get concatenated by the `cf-webmail:inject-email-handler` Vite plugin
  in `vite.config.ts` into `_worker.js` for the Worker's `email()` and
  `scheduled()` handlers, bypassing Vite's TS compilation.
- TypeScript modules in `src/routes/**` import them through `$lib/server/...`
  and SvelteKit/Vite handles both copies — that is fine, Vite de-dupes.

If you add TS-only syntax to one of these files, the worker bundle breaks at
deploy (or silently at runtime). Keep them plain.

The TypeScript files under `src/lib/i18n/`, by contrast, are compiled by the
normal Vite/SvelteKit pipeline and are never bundled into `_worker.js`. Add
TS syntax freely there.

## Quota system

Per-account soft caps enforced on every inbound and outbound write:

- `accounts.quota_bytes` — default `200 MiB`; range `[100 MiB, 10 GiB]`; `0` = unlimited.
- `accounts.quota_messages` — default `1000`; range `[0, 50000]`; `0` = unlimited.
- `accounts.storage_used_bytes` — cached `SUM(messages.size) + SUM(attachments.size)`;
  maintained incrementally on writes and reconciled nightly by the cron handler.

Guard points:

1. `src/lib/server/mail/inbound.js` — cheap fast-fail on raw RFC822 size before
   parsing, then a precise post-parse check including attachment bytes.
   Over-quota → `message.setReject('Mailbox full')`.
2. `src/lib/server/mail/outbound.js` `sendOutbound()` — sender pre-check.
   Over-quota → returns `{ ok: false, status: 413, error: 'Mailbox {kind} quota exceeded...' }`.
3. `outbound.js` `deliverLocal()` — recipient check. Over-quota → drops the
   local copy but the external Resend path still proceeds if the sender's quota allows.

UI surfaces:

- `/settings` Storage card (progress bar + counts).
- `/inbox` and `/[folder]` banners at `>=85%` (high) / `>=95%` (critical).
- `/compose` pre-send projection warning when send would exceed quota.
- `/admin/users` drawer has an Edit Quota modal (MB + message count, `0` = unlimited).

## API documentation

Two endpoints share a single source of truth at
`src/lib/server/api-docs/spec.ts` so they never drift apart:

- `GET /api-docs` (HTML, behind the mail layout) — interactive reference with a
  sticky table of contents, colour-coded HTTP verbs, and a copy-URL button.
- `GET /api/docs` (JSON, requires session) — machine-readable version for
  client SDK generation.

Both endpoints advertise the same catalogue: getting-started (auth, error
codes), account, messages, invitations (admin), user administration (admin),
and system. The sidebar footer of every logged-in page links to `/api-docs`;
the public landing footer on `/` also exposes the link.

When you add a new JSON endpoint, append it to `apiSections` in `spec.ts` —
the in-app reference and the JSON catalog pick it up automatically. Each entry
needs an `id`, `method`, `path`, `summary`, `description`, `auth`
(`'session' | 'admin' | 'public'`), and optionally `requestFields`,
`responseExample`, and `notes`. Anything you don't write a description for
should still get at least a one-line summary.

## Sessions

Login sessions live in D1 (`sessions` table, migration 0008), one row per
device; the JWT in the `session` cookie carries the row's `sid`. Sessions
slide: 30 days idle, JWT + cookie re-issued daily, `last_seen` bumped at most
every 5 minutes off the response path. `hooks.server.ts` signs a request out
only on a definitive answer (bad/expired JWT, missing/expired row); a D1
error returns 503 instead of redirecting to /login, and KV hiccups never
sign anyone out. Old KV `sessions:<accountId>` lists are migrated lazily on
first use. `destroyAllSessions(db, accountId, kv)` also revokes OAuth tokens.

## API keys

`src/lib/server/auth/api-keys.ts` (migration 0010): per-account `krsz_` keys,
hashed, no expiry, scoped. Only admin accounts can create or use them. `hooks.server.ts` accepts them on `/api/*` only,
against a deny-by-default route table (`ROUTE_SCOPES`). Add a new endpoint
there if keys should reach it. Keys always act with the `user` role.

## MCP endpoint

`/mcp` is a stateless MCP server (streamable HTTP, JSON responses) with its
own OAuth 2.1 authorization server — no extra bindings or secrets:

- `src/lib/server/mcp/server.ts` — JSON-RPC dispatch + tools (read-only plus
  `mark_read`).
- `src/lib/server/oauth/` — D1-backed clients/codes/tokens (hashed),
  discovery metadata, authorize-request validation.
- Routes: `/.well-known/oauth-protected-resource[/mcp]`,
  `/.well-known/oauth-authorization-server`, `/oauth/{register,authorize,token,revoke}`.
- `/oauth/token` and `/oauth/revoke` receive cross-site form POSTs with no
  Origin header; the Worker wrapper in `vite.config.ts` stamps a same-origin
  Origin on those two paths only, so SvelteKit's CSRF guard lets them
  through. Under `vite dev` that shim is absent — test the token endpoint
  with `wrangler dev` on a build.

## D1 query cost (migration 0009)

D1 bills by rows read, so request paths must not scan a mailbox:

- `folder_stats` (per account + folder: total, unseen, flagged,
  with_attachments, size_bytes) and `attachment_stats` (per account) are
  kept exact by SQL triggers on `messages` / `attachments`. Sidebar counts,
  list totals, quota checks, `/api/storage` and the admin user list read
  these instead of `COUNT(*)` / `SUM()` / `LIKE '%\Seen%'` scans. Any
  write path (including raw SQL) keeps them right; no app code needs to
  bump them. The nightly cron rebuilds both tables from the raw rows as a
  safety net (`rebuildStats`).
- `messages_fts` is an FTS5 `trigram` index (subject, from, to, cc,
  preview), synced by triggers. Search uses it for terms of 3+ characters
  and falls back to the per-account `LIKE` scan for shorter ones (trigram
  can't index 1–2 characters, which matters for 2-character Chinese words).
  `wrangler d1 export` does not support virtual tables, so drop
  `messages_fts` (and its three triggers) before an export if you need one.
- Folder lists page with a keyset cursor (`?page=N&before=<received_at>_<id>`
  / `&after=`) on `idx_messages_folder_page`; numbered page links still use
  OFFSET, but through an index-only rowid subquery. Starred uses the partial
  index `idx_messages_flagged_page`; queries must repeat its WHERE
  expression `instr(flags, '\Flagged') > 0` verbatim.
- The migration is purely additive, so the previous Worker version runs
  fine on the new schema (triggers keep the new tables current meanwhile).
  To remove it by hand:

  ```sql
  DROP TRIGGER messages_stats_ai; DROP TRIGGER messages_stats_ad; DROP TRIGGER messages_stats_au;
  DROP TRIGGER attachments_stats_ai; DROP TRIGGER attachments_stats_ad; DROP TRIGGER attachments_stats_au;
  DROP TRIGGER messages_fts_ai; DROP TRIGGER messages_fts_ad; DROP TRIGGER messages_fts_au;
  DROP TABLE messages_fts; DROP TABLE folder_stats; DROP TABLE attachment_stats;
  DROP INDEX idx_messages_folder_page; DROP INDEX idx_messages_flagged_page;
  DELETE FROM d1_migrations WHERE name = '0009_query_cost.sql';
  ```

## Internationalization

Five locales ship today: `en` (default), `zh-CN`, `zh-TW`, `ja`, `ko`. The
implementation lives under `src/lib/i18n/` and is documented in
[`src/lib/i18n/README.md`](src/lib/i18n/README.md). At a glance:

- `hooks.server.ts` picks the locale from the `krsz-lang` cookie first, then
  the `Accept-Language` header, then defaults to `en`. The chosen locale is
  injected into `<html lang="...">` via `transformPageChunk` so it lands
  before any client JS runs.
- `t(locale, key, params?)` returns a translated string; missing keys fall
  back to English. `MessageKey` is auto-derived from `en.ts` so typos in any
  translation file surface as TypeScript errors.
- Each translation file is `Partial<typeof en>` — adding a new key to
  `en.ts` does **not** require touching the other four files; untranslated
  keys fall back at runtime.
- Dev-mode diagnostic: when a translated page is loaded, the browser console
  reports coverage per locale (e.g. `[i18n] zh-CN is missing 12/247
  translations (95% coverage)`).
- The language picker (`LanguagePicker.svelte`) lives in the landing nav,
  auth-page footer, and mail topbar. It writes the cookie and reloads.

When you add a new UI string, add the key to `en.ts` first; everything else
flows from there.

## Cron

Cron `scheduled()` runs at `0 3 * * *`:

- Empty Trash older than 30 days: gather R2 keys, batch-delete, then DELETE
  messages + attachments, update folder counter.
- Reconcile every account's `storage_used_bytes` against reality. Only writes
  back if drift > 1 MiB.

The default 200 MiB cap is a deliberate tenant-level cap. With the Free plan's
10 GB R2 limit, that gives comfortable headroom for ~40 active users.

## Testing — DO NOT touch production accounts

Real accounts that exist in the live D1 **must not be deleted, password-changed,
quota-reduced, or otherwise modified during testing**:

- `admin@krsz.in`     — `4d6a636c-0374-4334-9b88-bd67e40622d8`
- `panicake@krsz.in`  — `54bcf4aa-19a9-46b1-be88-3e8dc86c5c68`
- `test@krsz.in`      — `6f72cab8-6916-47a9-ba49-8966ab6088fd`
- `hhsdd@krsz.in`     — `3faffe5a-e494-4286-bfb6-d592d3223181`

Their R2 message bodies and attachments must also not be deleted. If you need
to test something destructive, **create a temporary account via the invite API**:

```bash
# 1. As admin, create an invite (admin-only).
curl -b /tmp/cj -X POST https://cf-webmail.kurashizu123.workers.dev/api/invites \
  -H 'content-type: application/json' \
  -d '{"local_part":"tmp-foo","expires_in_hours":24,"notes":"agent test"}'

# 2. Register with the returned code.
curl -b /tmp/cj -X POST https://cf-webmail.kurashizu123.workers.dev/register \
  -F 'invite=<CODE>' -F 'local_part=tmp-foo' \
  -F 'password=tmp-Pass2026!' -F 'confirm_password=tmp-Pass2026!'

# 3. After tests, delete via admin console / API (admin can delete any account).
curl -b /tmp/cj -X DELETE https://cf-webmail.kurashizu123.workers.dev/api/admin/users \
  -H 'content-type: application/json' \
  -d '{"id":"<accountId>","confirmation":"tmp-foo@krsz.in"}'
```

**Don't** reset existing passwords directly via SQL to test login flows — you
will lock the real user out. Always log in through the form action with a
known password, or use a fresh temporary account.

**Don't** delete messages / attachments for existing accounts from R2 or D1
even when testing "delete" code paths. Use a temporary account.

**Don't** lower the quota on `admin@krsz.in` to test "mailbox full" — admin's
inbox is small but its quota change will silently shift on next reconciliation.
Use a temporary account with `quota_bytes` clamped via `set_quota` action.

### Synthetic test paths

The codebase used to ship `/api/test/inbound` and `/api/test/quota` endpoints
for verifying quota guards without depending on the email routing chain. They
were removed before the public release; reintroduce behind an admin-only guard
if needed. Alternative: create a temporary account, log in, and use the real
`/api/messages/send` and admin `set_quota` endpoints — that exercises the
production code paths.

### Wrangler gotchas

- `wrangler@4.111.0` → `error code: 10013` on Workers Assets upload.
  Pin `wrangler@4.112.0` (or newer) in deploy commands.
- Cloudflare KV is eventually consistent (≈ 60 s globally) — when writing a
  session token via `wrangler kv key put` and then immediately calling the
  Worker, you can hit a 303 redirect. Wait, or use the form-based login flow
  which writes the cookie in-band.
- Cross-site POST form submissions are forbidden by SvelteKit's CSRF guard.
  curl-based tests must send `Origin: https://cf-webmail.kurashizu123.workers.dev`
  and a matching `Referer`.

### OAuth token for ad-hoc Cloudflare API calls

If you need to call the Cloudflare API directly (e.g. to inspect Email
Routing rules), the OAuth token from `wrangler whoami` lives at
`~/.config/.wrangler/config/default.toml` under `oauth_token`. It has scopes
for `email_routing:write`, `workers:write`, `d1:write`, etc. Treat it as a
secret — don't commit it.

## Pre-existing svelte-check errors

`pnpm run check` currently reports **0 errors, 0 warnings**. If a future
change introduces errors, fix them before merging — don't paper over them.
The previous note about "30 pre-existing errors" (mostly `requestJson(...)`
returning `unknown` in admin pages and `event.dataTransfer` null checks) was
retired when the admin/users page and a couple of drop-zone handlers were
re-typed during the i18n and quota work.

## Validation checklist after edits

1. `pnpm run build` — must succeed; vite plugin must log
   `[cf-webmail] Injected email() handler + mail bundle into _worker.js`.
2. `pnpm dlx wrangler@4.112.0 deploy` — must succeed; check `schedule: 0 3 * * *`
   is in the deploy output.
3. Smoke-test `GET /api/health` — should return `{"ok":true,...,"bindings":{"DB":true,"SESSIONS":true,"MAIL":true},...}`.
4. If you touched `inbound.js` / `outbound.js` / `queries.js` / `storage.js`
   / `cron/maintenance.js`: deploy, then create a temp account and exercise
   the affected path (send, receive, empty trash, change quota, etc.).
5. If you touched `src/lib/i18n/` or any UI text: verify at least one
   non-English locale renders end-to-end (cookie `krsz-lang=ja` or
   `Accept-Language: ja`). Hard-refresh once to bypass the CDN edge cache.

## Git commit conventions

Do not add a `Co-Authored-By: Claude` (or any AI-attribution) trailer to
commit messages in this repo. This applies to every future commit,
regardless of tool defaults.

## License

MIT. See [`LICENSE`](LICENSE).
