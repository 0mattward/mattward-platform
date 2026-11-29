# Run status

Orchestrator: Opus 5.5. Started 2026-11-27. Resume from this file after a restart.

Current step: RUN COMPLETE 2026-11-29. Phase 1 and Phase 2 live. D10 watch PASS, D11 report committed (see REPORT.md).

| ID | Status | Branch | Worktree | Merge commit | Notes |
|---|---|---|---|---|---|
| T0.0 | done | main | - | c068faa | repos created, secrets generated |
| T0.1 | done | main | - | 8855408 | research auth copy |
| T1.1 | done | p1/scaffold | - | 3e57741 | platform scaffold + @mattward/auth |
| T1.2 | done | p1/homepage | - | 6635e9b (mattward-app main) | homepage |
| T1.3 | done | p1/migrations | - | 3e4b5a7 | migrations |
| T1.4a | done | p1/maintenance | - | f474cc3 (todaily main; PR #15 CI green) | todaily maintenance mode (early merge) |
| T1.4b | b1+b2 done (874b5d9; check, test:db 650, e2e 300 pass); reviewed in T1.8 | p1/integration | DailyGameTracker-wt/integration | | todaily shared auth |
| T1.5 | done | p1/auth-config | - | 8e1b617 | configure-auth.sh |
| T1.6a | done | p1/maint-remap | - | 9384d3a (TV main, deploys to Fly) | TV maintenance + remap (early merge) |
| T1.6b | fix-1 done (2aa1a6a, TV draft PR #28); Playwright QA in T1.8 | p1/integration | TradeViewer-wt/code-signin | | TV code-only sign-in |
| T1.6c | done (38b26a4; minors in TV fix round) | p1/integration | TradeViewer-wt/code-signin | | TV retire AUTH_DISABLED |
| T1.7 | done | p1/cutover-scripts | - | da5d8ef | cutover scripts |
| T1.8 | done (gate green) | - | - | - | real exports OK; merge 21 users, 1 overlap; local import of real data PASS (48 checks, owner once, body 86 KB); cross-app QA PASS (6 flows); TV full review no blocker/major; todaily full review running |
| C1-C12 | done (C12 02:35Z: todaily old project paused): maintenance 22:48Z–23:16Z; TV project paused; new project rjvzksuoqxidgbolhetx; import PASS 21 users; todaily main 360fc78, TV main a541afa; remap applied (2 leagues); C10 smoke PASS | - | - | - | Phase 1 cutover. C11 done early: mattward.app live (Vercel project mattward-app), www 308 to apex |
| T2.1 | done | p2/schema | - | d64b6ce (main, not pushed to prod) | dynastyff schema |
| T2.2a-f | a,b(+fix),G,P1a,P1b merged in p2/integration 744a23c (test:db 133 pass); P2 done (933bbbb); P3 done (9fe75ae, 188 db tests); P4 done (1489e9d, 265 db tests, FEAT-016 golden unchanged); P5a done (2816a34: src tsc 0, build ok, SQLite removed); P5b done (0a91daa: unit 2242, db 905, no product fixes); P5c done (golden 149/149; ab1de9a, 854552b); T2.3a done (TV ac93491, platform merged); T2.3b done (db 921, unit 2242); T2.3c done (f244bd8, db 913); T2.7: rehearsal 1 PASS (6/6); tick redesign merged (TV 8c67a0a, platform e9d64ab, db 920); re-review: 2 majors → tick fix-2 coding; rehearsal 2 running | p2/integration | TradeViewer-wt/p2 | | data layer port |
| T2.3a-c | done | p2/integration + platform p2/jobs | | | jobs |
| T2.4 | done (merged f9d8528) | p2/rate-events | TradeViewer-wt/p2-rate | | in-memory state to PG |
| T2.5 | done | p2/loader | - | 92a0d61 | SQLite loader |
| T2.6 | done (in p2/integration) | p2/vercel | - | 0e39412 | Vercel config |
| T2.7 | done | - | - | - | rehearsal 1 PASS; redesign re-review 2 majors -> fix-2 merged (TV 6c349e1/fb693fa, platform ca224af); earlier rehearsal-2 runs incomplete (usage limit); rehearsal 2 PASS 7/7 on fb693fa (load 48 tables, cron 200s, all UI routes, real refresh 15.5 s, poison archived unrun, account delete clean); fix-2 re-review: 1 major (latent archive_seed deadline) -> fix round 3 merged (17a1e78), re-review no blocker/major | 
| D1-D11 | done: D10 watch PASS (66/66 cron runs ok, 0 Vercel errors in the retained window, queues empty), D11 REPORT.md committed. Finished from the planning session after the orchestrator stopped on an expired Claude login; D8 20:34Z Fly CNAME removed, domain on Vercel, /login 200 server Vercel 20:35Z; pg_net kept the old DNS until net.worker_restart() 20:48Z, ticks 200 since; D9 PASS 20:40Z (cross-app sign-in/out, .mattward.app secure cookie, real league add synced in 62 s, league page 200, ra_usage 3, smoke user deleted, no orphans); fix-3 merged (TV main 17a1e78, db 933/933, re-review no blocker/major, prod D7 smoke re-run PASS); D7 PASS 19:45Z (TV main 4a32071 deployed to Vercel prod; smoke on vercel.app via share link: health, sign-in, me, leagues 200, usage 204, host-only secure cookie, sign-out; smoke user deleted, no orphans); D4 maintenance 09:54Z; D5 snapshot app-20261129T095522Z.db; D6 load committed 48 tables; D1, D3 done 09:55Z (6 migrations pushed, role login, Vault secrets); D2 done (Vercel project dynastyff: git connected, 8 prod env vars, Fluid on, Node 22, no domain) | - | - | - | Phase 2 cutover |
