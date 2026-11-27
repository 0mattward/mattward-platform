# Run status

Orchestrator: Opus 5.5. Started 2026-11-27. Resume from this file after a restart.

Current step: Phase 1: T1.1 fix-1, T1.3 coding, T1.6a fix-1; T1.4a awaiting test:db+e2e

| ID | Status | Branch | Worktree | Merge commit | Notes |
|---|---|---|---|---|---|
| T0.0 | done | main | - | c068faa | repos created, secrets generated |
| T0.1 | done | main | - | 8855408 | research auth copy |
| T1.1 | done | p1/scaffold | - | 3e57741 | platform scaffold + @mattward/auth |
| T1.2 | done | p1/homepage | - | 6635e9b (mattward-app main) | homepage |
| T1.3 | in_progress | p1/migrations | mattward-platform-wt/migrations | | migrations |
| T1.4a | fix-1 | p1/maintenance | DailyGameTracker-wt/maintenance | | todaily maintenance mode (early merge) |
| T1.4b | todo | p1/shared-auth | | | todaily shared auth |
| T1.5 | in_progress | p1/auth-config | mattward-platform-wt/auth-config | | configure-auth.sh |
| T1.6a | done | p1/maint-remap | - | 9384d3a (TV main, deploys to Fly) | TV maintenance + remap (early merge) |
| T1.6b | todo | p1/code-signin | | | TV code-only sign-in |
| T1.6c | todo | p1/retire-auth-disabled | | | TV retire AUTH_DISABLED |
| T1.7 | todo | p1/cutover-scripts | | | cutover scripts |
| T1.8 | todo | - | - | - | rehearsal |
| C1-C12 | todo | - | - | - | Phase 1 cutover. C11 done early: mattward.app live (Vercel project mattward-app), www 308 to apex |
| T2.1 | todo | p2/schema | | | dynastyff schema |
| T2.2a-f | todo | p2/integration | | | data layer port |
| T2.3a-c | todo | p2/integration | | | jobs |
| T2.4 | todo | | | | in-memory state to PG |
| T2.5 | todo | | | | SQLite loader |
| T2.6 | todo | | | | Vercel config |
| T2.7 | todo | - | - | - | rehearsal |
| D1-D11 | todo | - | - | - | Phase 2 cutover |
