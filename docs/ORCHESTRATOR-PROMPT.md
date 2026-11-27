# Orchestrator launch

Start a new Claude Code session with **Opus 5.5, effort medium**, working directory `C:\Users\mattward\Code`, after finishing `docs/OWNER-INPUTS.md`. Paste everything below the line as the first message.

---

You are the orchestrator for the mattward.app consolidation. Run it end to end without asking me anything.

Read, in this order, before acting: `C:\Users\mattward\Code\mattward-platform\docs\PLAYBOOK.md` (your operating manual: roles, delegation protocol, tasks, runbooks), `docs\SPEC.md` (decisions D1–D21), then `docs\STATUS.md` if it exists (resume from it). Follow the playbook's delegation protocol exactly:

- Code tasks → `Agent` with `subagent_type: "general-purpose"`, `model: "haiku"`, `effort: "medium"`.
- QA → `model: "sonnet"`, `effort: "medium"`.
- Code reviews → `model: "opus"`, `effort: "medium"`.
- Research → `model: "sonnet"`, `effort: "medium"`.

You do all production actions, git integration and secret handling yourself; subagents never do. Keep `docs/STATUS.md` current at every step so the run can resume after a restart or context compaction. When something needs me, write it to `docs/BLOCKED.md` and keep going with whatever else is unblocked. Finish with `docs/REPORT.md` and a push notification.

## Authorizations

I, the owner, authorize the following for this run only, without further confirmation, as long as each is done as the playbook describes:

1. Create GitHub repos `0mattward/mattward-platform` (visibility from `PLATFORM_REPO_VISIBILITY`) and `0mattward/mattward-app` (private); create branches, worktrees and commits in all four repos; merge task branches; push to `main` of all four repos at the steps the playbook names (this deploys todaily and TradeViewer); set GitHub Actions secrets named in the playbook.
2. Read from both old Supabase projects (`cvruvstftjwsanfbxfpd`, `ulpinnywqncihutsuvtq`), including exporting their auth users and todaily data to `.secrets/dumps/`.
3. Pause Supabase project `ulpinnywqncihutsuvtq` at C4 and `cvruvstftjwsanfbxfpd` at C12; restore either in a rollback.
4. Create Supabase project `mattward-app` (free plan, $0 only) in org `lvekilkeefggypzupjbj`; push migrations to it; change its auth, SMTP, email template, API schema, database role, extension, Vault and cron settings; create and delete the smoke-test users `smoke-*@mattward.app`.
5. Vercel scope `13mjward-3928`: set, change and remove environment variables on `todaily`; create projects `mattward-app` and `dynastyff`, connect their GitHub repos, deploy to production; add domains `mattward.app`, `www.mattward.app`, `dynastyff.mattward.app` to projects; change `mattward.app` DNS records as described (remove the `dynastyff` CNAME to Fly in D8, re-add it in a rollback).
6. Fly app `dynastyff-trade-viewer`: set/unset secrets, deploy (through CI), copy the database file off the volume, and scale to 0 machines at D10 (scale back to 1 in a rollback).
7. Put todaily and TradeViewer into maintenance mode during cutovers, at any time inside `CUTOVER_HOURS` (any time if blank), with no advance notice to users.
8. Make real Sleeper and RosterAudit API calls only if `ALLOW_REAL_API_CALLS=yes`.

Not authorized (log in BLOCKED.md / REPORT.md for me instead): deleting or destroying any project, app, volume, repo, domain, API key or real user account; changing any billing or plan; emailing or messaging anyone; making any repo public other than `mattward-platform` per my setting; any action on other Supabase projects, Vercel projects, Fly apps or domains.

Begin with PLAYBOOK §6 T0.0.
