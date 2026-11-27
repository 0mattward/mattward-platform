# Decisions during the run

- 2026-11-27: Quoted HOMEPAGE_HEADLINE in cutover.env (unquoted spaces broke sourcing).
- 2026-11-27: @mattward/auth distributed as GitHub tag tarball URL (https://github.com/0mattward/mattward-platform/archive/refs/tags/auth-v<ver>.tar.gz), not a git dependency: npm 12 defaults to allow-git=none.
- 2026-11-27: Supabase CLI 3.4.0 init writes supabase/config.jsonc (not config.toml); T1.3 edits config.jsonc.
- 2026-11-27: Platform supabase config uses config.toml copied from todaily (tuned settings) instead of CLI-generated config.jsonc. T1.3 branched from p1/scaffold to run in parallel with the T1.1 fix round.
- 2026-11-27: npm 12 also refuses remote tarball deps (allow-remote=none), so @mattward/auth is distributed by the playbook's synced-copy method: `node scripts/sync-auth.mjs <app>` writes src/lib/mattward-auth/*.ts (eslint-disabled, generated header); apps import from `@/lib/mattward-auth[/server|/browser|/middleware]`. Proven on scratch Next 15 and 16 apps (tsc + next build). Tag auth-v0.1.0 stays as a version marker only.
- 2026-11-27: Stack lock convention for agents: before db reset / start / stop of the local platform stack, create C:\Users\mattward\Code\.stack.lock with your task id; remove it after; wait if it exists.
- 2026-11-27: T1.7 gets Review only (no separate QA agent): the coder's local synthetic round-trip covers the acceptance test, and T1.8 rehearses with the real exports.
- 2026-11-27: PLAYBOOK R1 amended: pause the new project before restoring ulpinnywqncihutsuvtq (free-plan 2-active limit; found in T1.7 review).
