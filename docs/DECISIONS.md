# Decisions during the run

- 2026-11-27: Quoted HOMEPAGE_HEADLINE in cutover.env (unquoted spaces broke sourcing).
- 2026-11-27: @mattward/auth distributed as GitHub tag tarball URL (https://github.com/0mattward/mattward-platform/archive/refs/tags/auth-v<ver>.tar.gz), not a git dependency: npm 12 defaults to allow-git=none.
- 2026-11-27: Supabase CLI 3.4.0 init writes supabase/config.jsonc (not config.toml); T1.3 edits config.jsonc.
- 2026-11-27: Platform supabase config uses config.toml copied from todaily (tuned settings) instead of CLI-generated config.jsonc. T1.3 branched from p1/scaffold to run in parallel with the T1.1 fix round.
- 2026-11-27: npm 12 also refuses remote tarball deps (allow-remote=none), so @mattward/auth is distributed by the playbook's synced-copy method: `node scripts/sync-auth.mjs <app>` writes src/lib/mattward-auth/*.ts (eslint-disabled, generated header); apps import from `@/lib/mattward-auth[/server|/browser|/middleware]`. Proven on scratch Next 15 and 16 apps (tsc + next build). Tag auth-v0.1.0 stays as a version marker only.
- 2026-11-27: Stack lock convention for agents: before db reset / start / stop of the local platform stack, create C:\Users\mattward\Code\.stack.lock with your task id; remove it after; wait if it exists.
- 2026-11-27: T1.7 gets Review only (no separate QA agent): the coder's local synthetic round-trip covers the acceptance test, and T1.8 rehearses with the real exports.
- 2026-11-27: PLAYBOOK R1 amended: pause the new project before restoring ulpinnywqncihutsuvtq (free-plan 2-active limit; found in T1.7 review).
- 2026-11-27: todaily account deletion keeps auth.admin.deleteUser (server, service role) instead of public.delete_own_account(); same effect (auth user deleted, todaily rows cascade) and keeps its live-user check. Deviation from T1.4b step 6.
- 2026-11-27: At C8 also point todaily's Vercel Preview env (Supabase URL/keys) at the new project, without COOKIE_DOMAIN, so previews keep working after C12 pauses the old project.
- 2026-11-27: T1.8 gate green: real-data local import PASS, cross-app QA PASS (6 flows), full-diff reviews of todaily and TradeViewer have no blocker/major findings; minor doc fixes applied in small fix commits.
- 2026-11-27: New Supabase project mattward-app ref rjvzksuoqxidgbolhetx (us-east-2, free, $0).
- 2026-11-27: Phase 2 agents use C:\Users\mattward\Code\.tv-sqlite-copy\app.db (checkpointed copy of the owner's local TradeViewer/data/app.db, as PLAYBOOK T2.1 prescribes), read-only, never printing row data. The production snapshot (D5) stays in .secrets/dumps and is loaded by the orchestrator only.
- 2026-11-28: T2.3a tick worker takes its advisory lock on a session-mode connection (DATABASE_URL_SESSION, Supavisor session pooler 5432) or uses pg_try_advisory_xact_lock; never a session lock through the transaction pooler (6543). From T2.1 review.
