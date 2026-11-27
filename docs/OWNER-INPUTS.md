# Owner inputs: do these before starting the orchestrator

Everything the run needs from you. After this list the orchestrator should not need you until the final report.
Secrets go in `C:\Users\mattward\Code\mattward-platform\.secrets\cutover.env` (gitignored, already created with blank lines). Never paste them into chat.

| # | Input | How | Where it goes |
|---|---|---|---|
| 1 | **Both app repos clean on `main`** | TradeViewer is on branch `specs-feat-026-027-live` with uncommitted spec changes; todaily has a modified `docs/tasks/STATUS.md`. Commit/merge them and leave both repos on `main` with `git status` empty. | repos |
| 2 | **Supabase access token** | dashboard → Account → Access Tokens → "Generate new token" | `SUPABASE_ACCESS_TOKEN` |
| 3 | **Resend SMTP key** | resend.com → API Keys → Create: name `mattward-app-supabase`, "Sending access", domain `mattward.app` | `RESEND_SMTP_KEY` |
| 4 | **RosterAudit key** and **TradeViewer's current Supabase anon key** (rollback only) | RA key: your records or `TradeViewer/.env`. Anon key: Supabase dashboard → project `ulpinnywqncihutsuvtq` → Settings → API Keys | `RA_API_KEY`, `OLD_TV_SUPABASE_ANON_KEY` |
| 5 | **Your email** | the address you use on both apps | `OWNER_EMAIL` |
| 6 | **`mattward-platform` repo visibility** | `public` (recommended: it holds only migrations, templates and the auth helper, no secrets; lets Vercel and CI fetch it with no tokens) or `private` (then also create a fine-grained token with read-only Contents on that repo) | `PLATFORM_REPO_VISIBILITY`, `PLATFORM_READ_TOKEN` |
| 7 | **Vercel can see the new repos** | github.com → Settings → Applications → Vercel → Configure → Repository access: "All repositories" (or add `mattward-app`, `mattward-platform`, `dynastyff-trade-viewer` once created; "All" avoids a mid-run block) | GitHub |
| 8 | Homepage headline and intro (optional) | e.g. headline "Software engineer", intro 1–2 sentences | `HOMEPAGE_HEADLINE`, `HOMEPAGE_INTRO` |
| 9 | Cutover hours (optional) | e.g. `07-23` New York time; blank = any time. Outages: todaily ~20–40 min, TradeViewer sign-in ~30–60 min, no advance notice to users | `CUTOVER_HOURS` |
| 10 | Real API calls (optional) | `yes` lets agents sync a real Sleeper league with RosterAudit values during rehearsal and smoke tests (uses some of the 5000/day RA budget); `no` = fixtures only, less verification | `ALLOW_REAL_API_CALLS`, `SMOKE_LEAGUE_ID` |
| 11 | **Machine ready for a long unattended run** | Docker Desktop running and set to start at login; Windows sleep off while plugged in; Claude app "keep awake" on; stay signed in to `vercel`, `fly`, `gh` (they are now) | this PC |
| 12 | **Session permissions** | Start the orchestrator in a permission mode that does not stop for every command (auto mode, or bypass permissions if you accept that risk). Approval prompts left waiting will stall the run | Claude Code |
| 13 | **Review the authorization list** | Read §Authorizations in `docs/ORCHESTRATOR-PROMPT.md`; strike anything you don't want done unattended | prompt |

Optional now: delete the Resend key named `Claude` (the run does not use it).

Check yourself before launching (prints only which names are blank):

```powershell
Select-String -Path C:\Users\mattward\Code\mattward-platform\.secrets\cutover.env -Pattern '^(OWNER_EMAIL|SUPABASE_ACCESS_TOKEN|RESEND_SMTP_KEY|RA_API_KEY|OLD_TV_SUPABASE_ANON_KEY|PLATFORM_REPO_VISIBILITY)=$' | ForEach-Object { $_.Line }
```
