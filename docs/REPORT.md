# mattward.app consolidation: final report

Run by the orchestrator (Opus 5.5), 2026-11-27 to 2026-11-29. Phase 1 and Phase 2 are both live. Details: `STATUS.md` (every task), `DECISIONS.md` (every decision), `FOLLOWUPS.md` (minor items left out).

## What is live

| | Where | Data | Notes |
|---|---|---|---|
| Homepage | `https://mattward.app` (Vercel `mattward-app`); `www` 308 to apex | none | repo `0mattward/mattward-app` (private) |
| todaily | `https://todaily.mattward.app` (Vercel `todaily`) | Supabase `mattward-app`, schema `todaily` | live since 2026-11-27 23:16Z |
| DynastyFF Trade Viewer | `https://dynastyff.mattward.app` (Vercel `dynastyff`, region cle1, Fluid) | Supabase `mattward-app`, schema `dynastyff` (role `dynastyff_app`) | live since 2026-11-29 20:35Z; Fly scaled to 0 at 20:49Z |
| Shared auth | Supabase `mattward-app` (ref `rjvzksuoqxidgbolhetx`, us-east-2, free) | 21 merged users | 6-digit email codes only (Resend SMTP); one session cookie on `.mattward.app` shared by both apps |
| Background jobs | pg_cron `dynastyff-tick` every minute → pg_net → `POST /api/jobs/tick` (Vault: `dynastyff_tick_url`, `dynastyff_cron_secret`) | pgmq `dynastyff_sync`, `dynastyff_values` | lease row, 45 s budget, resumable syncs, RosterAudit 5000/day cap in `ra_usage` |

Old Supabase projects `cvruvstftjwsanfbxfpd` (todaily) and `ulpinnywqncihutsuvtq` (TradeViewer auth) are **paused**, not deleted. Fly app `dynastyff-trade-viewer` has 0 machines; its volume `vol_vde1qlz0729zwow4` (the SQLite file, unchanged since the D5 snapshot) is kept.

## Repos (main heads at the end of the run)

- `0mattward/mattward-platform` (public): `b9b3aba` or later. Migrations, `@mattward/auth` (tag `auth-v0.1.0`, synced copies in each app), cutover scripts, runbooks, these docs.
- `0mattward/mattward-app` (private): `c08ef50`.
- DailyGameTracker (todaily): `360fc78` Merge shared mattward.app platform (Phase 1).
- TradeViewer: `17a1e78` Merge tick fix round 3 into main (contains `4a32071` Phase 2 merge: Postgres, job queue, Vercel).

## Tasks

Phase 1: T0.0–T0.1, T1.1–T1.8 and cutover C1–C12 done (merge commits in `STATUS.md`). Import of 21 users with one overlap (the owner), TradeViewer remap applied, C10 cross-app smoke PASS, old todaily project paused at C12.

Phase 2: T2.1 schema, T2.2a–f data-layer port (SQLite removed; golden API parity 149/149), T2.3a–c job queue / resumable syncs / value jobs, T2.4 limits to Postgres, T2.5 SQLite loader, T2.6 Vercel config, T2.7 rehearsals. Reviews found and fixed: jsonb double-encoding in the loader, a lock-holding tick transaction (deadlock) → tick redesigned around a lease row, poison messages never archived, archive seed never imported in production, archive seed ignoring the tick deadline (fix rounds 1–3, each re-reviewed; final re-review: no blocker or major). Final gates: platform pgTAP 48/48, TradeViewer unit 2262, DB 933/933, build OK; rehearsal 2 PASS 7/7 on the real data copy.

Cutover D1–D10 (2026-11-29): maintenance 09:54Z → snapshot (quick_check ok) → production load (48 tables verified, pk digests match) → Vercel production deploy, smoke PASS → DNS switch 20:34Z → D9 smoke PASS (cross-app sign-in and sign-out with todaily, shared secure cookie, real league added and synced in 62 s) → Fly scaled to 0 20:49Z → 1 h watch (see below).

TradeViewer was in maintenance for about 10 h 40 min (09:54Z–20:35Z). The cutover started (D1–D6) before the T2.7 rehearsal gate had passed, against PLAYBOOK order. A later review then found major issues in the tick worker, and the owner chose to stay in maintenance until fix rounds 2–3 and rehearsal 2 passed and were re-reviewed. Lesson for future runs: hold D4 (maintenance) until every pre-cutover gate is green.

## D10 watch

Checked 21:54–21:56Z for 20:50–21:56Z, after the orchestrator session stopped on an expired Claude login. The checks were finished from the planning session.

- pg_cron `dynastyff-tick`: 66 runs, all `succeeded`. pg_net responses from `/api/jobs/tick`: 65 × 200 and 1 × 204 (lease held by another tick), none failed.
- Queues `dynastyff_sync` and `dynastyff_values`: empty. Sync runs started since 20:30Z: 2, both `complete`; none running or errored.
- Vercel runtime logs at `level:error`: 0 for `dynastyff` and 0 for `todaily` in 21:26–21:56Z. Hobby keeps only the last 30 minutes, so 20:50–21:26Z could not be checked; the cron and sync results above cover that window for TradeViewer.
- `https://mattward.app`, `https://todaily.mattward.app`, `https://dynastyff.mattward.app/login` and `/api/health`: all 200; dynastyff served by Vercel. Fly: no machines.

Result: PASS.

## Notable decisions (all in DECISIONS.md)

- `@mattward/auth` ships as a synced source copy (npm 12 refuses git and remote-tarball dependencies).
- One shared local Supabase stack guarded by `C:\Users\mattward\Code\.stack.lock`; one DB-testing agent at a time.
- D6 loaded from a copy of the snapshot without 2 usage rows of already-deleted smoke accounts.
- After the DNS switch pg_net kept the old (Fly) address for 14+ minutes; `select net.worker_restart()` fixed it. Restart the pg_net worker after any DNS change of a pg_net target.
- The protected `*.vercel.app` deployment URL was smoke-tested through a Vercel share link (expires after 23 h; the app's own sign-in still applies).

## Owner's remaining manual steps

1. **Fly:** after ~2 weeks of stable running, destroy the Fly app `dynastyff-trade-viewer` and its volume `vol_vde1qlz0729zwow4` (`fly apps destroy dynastyff-trade-viewer`). Until then, rollback R2 in PLAYBOOK is possible.
2. **Supabase:** after ~90 days, delete the paused projects `cvruvstftjwsanfbxfpd` and `ulpinnywqncihutsuvtq`.
3. **Resend:** delete the API keys `todaily-supabase`, `DynastyFF Trade History` and `Claude`. The new project uses its own key.
4. **Supabase token:** revoke the personal access token used for this run; optionally rotate the `mattward-app` database password (NEW_DB_PASSWORD) and the `dynastyff_app` password (update `DATABASE_URL` on Vercel `dynastyff` if you do).
5. **Secrets on disk:** once satisfied, delete `C:\Users\mattward\Code\mattward-platform\.secrets\` (cutover.env, user-data dumps, SQLite snapshots, Vercel link folders) and `C:\Users\mattward\Code\.tv-sqlite-copy\`.
6. **TradeViewer specs:** sign off the "Amended (T1.6c / D18)" notes in FEAT-019, FEAT-027, specs/04-architecture-and-deployment.md and the new FEAT-028, and copy them to the Obsidian vault (AGENTS.md rule). The Phase 2 move to Postgres and Vercel also changes specs/04; review it there.
7. **Optional cleanup:** remove the stale git worktrees under `C:\Users\mattward\Code\TradeViewer-wt\`, `DailyGameTracker-wt\` and `mattward-platform-wt\` and their merged branches.
8. **Follow-ups:** `FOLLOWUPS.md` lists the minor items left out (RosterAudit retries vs the daily count, archive_seed scheduling details, CSV template example, pinning todaily CI to a platform SHA, and others).

## Not done (not authorized)

Nothing was deleted or destroyed except the smoke-test users. No billing or plan changes, no emails or messages to anyone, no repo made public other than mattward-platform.
