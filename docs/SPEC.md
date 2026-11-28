# mattward.app platform consolidation: spec

Status: draft for owner review, 2026-11-27. Source of decisions: planning session with Matt (owner).
Audience: coding subagents. Each task in §8 is written to be handed off on its own; read §1–§7 first.

## 1. Goals

1. A public homepage at `https://mattward.app` that routes to every project and can go on a resume. No login.
2. One Supabase project for everything, one Postgres schema per app.
3. One shared account per person, valid on every app; signing in on one app signs you in on all (shared session on `.mattward.app`).
4. TradeViewer (dynastyff) leaves Fly.io completely: its SQLite data moves to Postgres, its background work moves to a Supabase queue.
5. Sign-in email and wording become generic (not todaily-branded).

Non-goals (for now): portfolio/"skills showcase" content beyond a first version, per-app access control, a central login page, OAuth providers.

## 2. Current state (as surveyed 2026-11-27)

**Update 2026-11-28 (Phase 1 live):** Supabase project `mattward-app` (ref `rjvzksuoqxidgbolhetx`, us-east-2, free) holds all auth (21 merged users) and todaily data in schema `todaily`. todaily (Vercel) and TradeViewer (still Fly + SQLite) both sign in with 6-digit codes against it and share the session cookie on `.mattward.app`. Homepage live at `https://mattward.app` (Vercel project `mattward-app`). Old projects `cvruvstftjwsanfbxfpd` and `ulpinnywqncihutsuvtq` are paused (backups; owner deletes after ~90 days). The table below is the pre-consolidation survey.

| | todaily (`DailyGameTracker/`) | dynastyff trade viewer (`TradeViewer/`) |
|---|---|---|
| Stack | Next.js 16.4, React 19.3, `@supabase/ssr` 0.12 | Next.js 15.5, React 19.3, `@supabase/ssr` 0.12, better-sqlite3, TanStack Query |
| Hosting | Vercel project `todaily` on the Hobby scope `13mjward-3928`, **live** at `https://todaily.mattward.app` (7 real users) | Fly.io app `dynastyff-trade-viewer` (one always-on machine, `ewr`), `dynastyff.mattward.app` |
| Supabase | Project `todaily`, ref `cvruvstftjwsanfbxfpd`, us-east-2. App data in `public` (profiles 7, games, results, groups, group_members, group_game_settings, inbox_items, ingest_tokens, admin_audit) with RLS | Project ref `ulpinnywqncihutsuvtq`, us-east-2. **Auth only** (15 users) |
| App data | Postgres, migrations in `supabase/migrations/` | SQLite file `data/app.db` (~24 MB + WAL) on a Fly volume; schema + idempotent migrations in `src/lib/db/` |
| Sign-in | Email 6-digit OTP codes only (6 digits, 10 min). Template `supabase/templates/code.html` | Email + password; invite/recovery links via `/auth/confirm`; `/auth/forgot-password`, `/auth/update-password`, `pw_fresh` cookie; open sign-up behind `SIGNUPS_ENABLED` |
| Background work | Cron routes (`CRON_SECRET`) | In-process: Sleeper syncs, RosterAudit backfill (one serialized client, 50 req/min, 5000/day), in-memory rate limiters, `globalThis` singletons |
| Email | Both projects already send through Resend SMTP. Resend domain `mattward.app`: verified, sending enabled, region us-east-1. Resend API keys: `todaily-supabase` (todaily project's SMTP), `DynastyFF Trade History` (TradeViewer project's SMTP), `Claude` (temporary, owner deletes after this effort) | |
| DNS | `mattward.app` nameservers are `ns1/ns2.vercel-dns.com` (checked 2026-11-27). `dynastyff` is a CNAME to `dynastyff-trade-viewer.fly.dev`. The domain (registrar Vercel, expires 2027-11-12) and the `todaily` project are both on the Vercel Hobby scope `13mjward-3928`, which the local Vercel CLI is logged in to. The Vercel MCP connector lists no domains for its team; use the CLI for domains and DNS | |

Supabase org is on the free plan: **max 2 active projects**. Both slots are in use.

## 3. Decisions

| # | Decision |
|---|---|
| D1 | **New** Supabase project (working name `mattward-app`, us-east-2). Both old projects are retired after cutover (paused, kept ~90 days as backup, then deleted by the owner). |
| D2 | Free-plan slot: at cutover, export TradeViewer's auth users, **pause** its project, create the new one. TradeViewer sign-in is down for that window. |
| D3 | Schemas: `todaily`, `dynastyff`. `public` holds only shared RPCs called by every app (`public.delete_own_account()`). A `core` schema is created for future shared tables but starts empty. |
| D4 | **Codes only** everywhere (email OTP, 6 digits, 10 min). TradeViewer drops passwords, reset links, `/auth/confirm`, `/auth/update-password`, `/auth/forgot-password`, and `pw_fresh`. |
| D5 | **Shared session**: auth cookies set with `Domain=.mattward.app` (prod only), same project = same cookie name. Each app keeps **its own** login page (same code flow, same look of the email). The homepage has no login. |
| D6 | Account merge: **same email = one account**. Where both exist, keep todaily's user ID and remap TradeViewer data. Owner supplies a manual list of extra pairs (same person, different emails). |
| D7 | Email: reuse the existing Resend domain. Sender `mattward.app <login@mattward.app>`. One generic code-only template for both "Confirm signup" and "Magic link". |
| D8 | **Two phases.** Phase 1: new project, todaily moved to `todaily` schema, auth merged, TradeViewer (still SQLite on Fly) switched to new auth. Phase 2: TradeViewer data to Postgres, jobs to queue, TradeViewer to Vercel, Fly removed. |
| D9 | TradeViewer background work: **pgmq queue + pg_cron** calling a time-boxed worker route on Vercel (via `pg_net`), see §6. |
| D10 | Repos: keep `DailyGameTracker` and `TradeViewer`; add `mattward-app` (homepage) and `mattward-platform` (this repo: shared migrations + shared auth package). See §5. |
| D11 | Homepage: start as an app launcher with light portfolio framing; structured so it can grow into a skills showcase later. |

### Further decisions (D12, D13 confirmed by owner 2026-11-27; D14–D17 are defaults)

- **D12 Migrations live in `mattward-platform/supabase/`**, not in each app repo. One hosted project has one migration history (`supabase_migrations.schema_migrations`); pushing from two repos makes `supabase db push` fail on "remote migrations not found locally". Apps' local dev runs the stack from this repo (`supabase start` in `mattward-platform`). App repos keep only generated types.
- **D13 Any account can use any app.** Apps create their per-app rows on first sign-in (todaily already does, `src/server/first-sign-in.ts`). Supabase "Allow new users to sign up" becomes one global switch; TradeViewer's `SIGNUPS_ENABLED` gate and daily cap stay as app-level checks on its own sign-up form only.
- **D14 Account deletion deletes the person everywhere.** Each app's delete page says so. Every per-app table references `auth.users(id) on delete cascade` (Phase 2 for dynastyff).
- **D15 `todaily` schema is exposed** to the Data API (it uses supabase-js + RLS from the browser). **`dynastyff` is not exposed**: TradeViewer stays server-only and talks to Postgres directly (postgres.js through the Supavisor transaction pooler) with a dedicated role. RLS is still enabled on its tables, with no policies for `anon`/`authenticated`.
- **D16 Vercel region** for all apps: `cle1` (closest to us-east-2).
- **D17 Hosts**: `mattward.app` (homepage; `www` redirects to apex), `todaily.mattward.app`, `dynastyff.mattward.app`. All on the Vercel Hobby scope `13mjward-3928`.
- **D18 TradeViewer's `AUTH_DISABLED` mode is retired** (in T1.6). Local dev uses the local Supabase stack with real code sign-in (codes appear in the stack's mail catcher). This removes the `""` account key and the unscoped `userId = null` paths, which would otherwise need their own Postgres handling.
- **D19 No app is invite-only.** TradeViewer's `SIGNUPS_ENABLED` switch and `MAX_SIGNUPS_PER_DAY` stay only as abuse controls.
- **D20 Homepage ships without personal links** (GitHub, LinkedIn, resume) and without links to source repos. The data file keeps optional fields for them, hidden when unset.
- **D21 Project name `mattward-app`, free plan.** Risk: free projects pause after about 7 days of inactivity. Real traffic plus the TradeViewer cron tick (which queries the database through the pooler every minute) should count as activity. T0.3 confirms what Supabase counts; if needed, add a daily keep-alive query.

## 4. Target architecture

```
                 Vercel (team, region cle1)                     Supabase project "mattward-app" (us-east-2)
 mattward.app ───────── homepage (static, no auth)              auth.*        one user table, OTP codes, Resend SMTP
 todaily.mattward.app ─ todaily (Next 16) ── supabase-js ─────▶ todaily.*     exposed to Data API, RLS
 dynastyff.mattward.app dynastyff (Next 15→) ─ postgres.js ───▶ dynastyff.*   NOT exposed; server-only role
                              ▲  /api/jobs/tick (CRON secret)    core.*        empty, reserved
                              └──────────── pg_net ◀── pg_cron   pgmq queues   dynastyff_sync, dynastyff_values
 Cookie: sb-<ref>-auth-token, Domain=.mattward.app, Secure, SameSite=Lax
```

## 5. Repos and shared code

### `mattward-platform` (new; this folder)

```
supabase/config.toml           one local stack for all apps; OTP length 6, expiry 600 s; schemas todaily, dynastyff exposed list = [public, todaily]
supabase/migrations/           ALL migrations (core, todaily, dynastyff), timestamp-ordered
supabase/templates/code.html   generic code-only email
supabase/seed.sql
packages/auth/                 @mattward/auth (TypeScript, no build step required beyond tsc)
scripts/                       cutover scripts (§7)
docs/SPEC.md                   this file; docs/RUNBOOK.md (cutover)
```

### `@mattward/auth` package

Consumed by both apps from the GitHub tag tarball (`"@mattward/auth": "https://github.com/0mattward/mattward-platform/archive/refs/tags/auth-v0.1.0.tar.gz"`; chosen in T1.1 because npm 12 refuses git dependencies by default). Must work on Next 15 and 16. Contents:

- `cookieOptions(env)`: `{ domain: COOKIE_DOMAIN || undefined, path: "/", sameSite: "lax", secure: isHttps }`. `COOKIE_DOMAIN=.mattward.app` in prod; unset locally (host-only cookies on localhost).
- `createServerClient` / `createBrowserClient` / middleware `updateSession` wrappers around `@supabase/ssr` that always pass `cookieOptions`. Accept an optional `db.schema`.
- `sendCode(email, { shouldCreateUser })` → `signInWithOtp`; `verifyCode(email, token)` → `verifyOtp({ type: "email" })`. No `emailRedirectTo` (codes only).
- `safeNextPath(next, allowedHosts)`: allows same-origin paths and `https://{mattward.app,*.mattward.app}` only.
- `signOut()` uses `scope: "global"` so signing out on one app signs out everywhere (cookie is shared anyway).
- Env validation helper and shared constants (OTP length, expiry).

UI (login pages, forms) stays in each app.

## 6. TradeViewer background work on Postgres (Phase 2)

- Extensions: `pgmq`, `pg_cron`, `pg_net`.
- Queues: `dynastyff_sync` (one message per sync run: chain walk, seasons, players, weekly, values phase) and `dynastyff_values` (RosterAudit history downloads, one player/format per message).
- `pg_cron` every minute: `net.http_post` to `https://dynastyff.mattward.app/api/jobs/tick` with header `Authorization: Bearer <CRON_SECRET>` (secret in Supabase Vault).
- The tick route takes `pg_try_advisory_lock(<constant>)`; if not acquired, returns 204 (keeps "one serialized RosterAudit client" globally). It processes messages until ~45 s elapsed (Vercel function `maxDuration` 60), then releases. A sync run is split into resumable steps; each step's progress is stored in `dynastyff.sync_runs` so the next tick continues. Visibility timeout on reads so a crashed tick's message reappears.
- User-triggered sync: `POST /api/leagues` inserts the run, enqueues, and also fires one tick immediately (`fetch` without awaiting the result, or `after()`), so a sync starts without waiting for cron.
- RosterAudit pacing: 1200 ms spacing inside a tick; daily 5000 cap counted in a table (`dynastyff.ra_usage(day, count)`); 429 `Retry-After` stores a `not_before` on the message.
- All in-memory state moves to Postgres: auth form attempt limits, `/api/usage` per-minute limit, rate limiter state. `globalThis` singletons stay only for pure caches.
- Sync progress polling (`GET /api/sync/:runId`) reads `sync_runs`; unchanged API contract.

## 7. Cutover

See `docs/PLAYBOOK.md` §8 (Phase 1) and §10 (Phase 2). The playbook is the executable version.

## 8. Tasks

See `docs/PLAYBOOK.md`. Task IDs there supersede the earlier draft list.

## 9. Open questions for the owner

None open. Resolved 2026-11-27: D12 (migrations in platform repo), D18 (`AUTH_DISABLED` retired), D19 (no invite-only apps), D20 (no personal links yet), D21 (name and free plan), T0.2 (only the owner's email overlaps) and T0.3 (DNS and Resend confirmed).
