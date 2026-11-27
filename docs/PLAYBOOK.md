# mattward.app consolidation: orchestrator playbook

The executable plan for `docs/SPEC.md`. The orchestrator reads this file top to bottom before doing anything, then works through the phases in order. SPEC.md holds the *what* and *why* (decisions D1–D21); this file holds the *how*, *who* and *in what order*. Where they disagree, SPEC.md decisions win and the orchestrator records the conflict in `docs/DECISIONS.md`.

---

## 1. Roles and models

| Role | Who | Model / effort | Does | Never does |
|---|---|---|---|---|
| Orchestrator | the main session | Opus 5.5, medium | Plans, splits work, writes subagent prompts, owns git (branches, merges, pushes), runs **every production action**, owns `docs/STATUS.md`, resolves conflicts, fixes what subagents cannot | Hand a production action or a secret to a subagent |
| Coder | subagent, `general-purpose` | `model: "haiku"`, `effort: "medium"` | Implements one task in one worktree, runs the task's checks, commits on the task branch | Push, merge, touch production, read `.secrets/`, edit files outside its file list |
| QA | subagent, `general-purpose` | `model: "sonnet"`, `effort: "medium"` | Verifies a finished task against its acceptance criteria: runs every check, adds missing tests, exercises the app (Playwright) where the task has UI, reports pass/fail with evidence | Fix product code (it may add/fix tests only), push, merge |
| Reviewer | subagent, `general-purpose` | `model: "opus"`, `effort: "medium"` | Reviews the task diff for correctness, security, spec conformance and maintainability; returns ranked findings | Edit files |
| Researcher | subagent, `general-purpose` | `model: "sonnet"`, `effort: "medium"` | Verifies an external fact (Supabase/Vercel behavior) with docs and a local experiment | Touch production |

`Explore` agents (read-only) may be used by the orchestrator for broad code searches, `model: "haiku"`.

All `Agent` calls pass `model` and `effort` explicitly. Do not use `subagent_type: "fork"` (it ignores the model override).

## 2. Operating rules

1. **Autonomy.** Run without asking the owner. The owner pre-authorized the actions in `docs/ORCHESTRATOR-PROMPT.md` §Authorizations. Anything not on that list is not authorized: log it in `docs/BLOCKED.md`, continue with other unblocked work, and when nothing is unblocked, finish with a report.
2. **No permanent deletions** of anything outside a working tree: no project/app/volume/repo/key/user deletion except the smoke-test user (§8 C10). Pausing and scaling to zero are allowed; destroying is the owner's job (§11).
3. **Secrets.** All secrets live in `C:\Users\mattward\Code\mattward-platform\.secrets\cutover.env` (gitignored). Load them only inside a single Bash command (`set -a; . /c/Users/mattward/Code/mattward-platform/.secrets/cutover.env; set +a; <command>`), never echo, print, log, commit, or put them in a subagent prompt, a commit message, a file outside `.secrets/`, or a URL. Values the orchestrator generates (DB passwords, `CRON_SECRET`) are appended to that file. Dumps containing user data go in `.secrets/dumps/` only.
4. **Production is orchestrator-only.** Subagents work only against local stacks, fixtures and copies.
5. **Deploy-on-merge hazards.** Pushing `main` deploys: todaily → Vercel production; TradeViewer → Fly (CI `deploy` job). Phase work stays on branches and lands on `main` only at the step that says so. "Safe early merges" are listed per task.
6. **Checks before any merge**, in the repo concerned:
   - todaily: `npm run check`, `npm run test:db`, `npm run test:e2e` (local stack from mattward-platform).
   - TradeViewer: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` (AGENTS.md rule).
   - mattward-platform: `npx supabase db reset` clean, `npm test` in `packages/auth`, `npm run typecheck`.
   - mattward-app: `npm run lint`, `npm run typecheck`, `npm run build`.
7. **Repo conventions win.** Each app repo's `AGENTS.md`/`CLAUDE.md` applies inside it (TradeViewer: specs mirror rules, additive migrations until Phase 2, commit style). TradeViewer's `specs/` is owner-approved: record behavior changes from this project as new `FEAT-0xx` files there (copy `_TEMPLATE.md`), do not rewrite old specs.
8. **Git.** Commit messages: short imperative summary, body optional, end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never `--no-verify`, never force-push `main`. Branch names `p1/<task>`, `p2/<task>`.
9. **Stop conditions.** Stop the run and write the final report if: a production step fails and its rollback also fails; data counts disagree after a migration and the cause is unclear; a check that passed before cutover fails in production and a fix is not obvious within ~30 minutes. In every case leave production in the last known-good state (run the rollback).
10. **Local stack discipline.** Only one Supabase stack runs at a time. Before `npx supabase start` in mattward-platform, stop others: `npx supabase stop --all` (if unsupported, `npx supabase stop` in `DailyGameTracker`). Docker must be running (`docker info`).
11. **Progress notifications.** At each phase boundary and on a stop, send a `PushNotification` (if available) with one line of status.

## 3. Delegation protocol

### 3.1 Task loop

For every task marked *delegated*:

1. **Prepare** (orchestrator): create the branch and worktree: `git -C <repo> worktree add ../<repo>-wt/<task> -b <branch> <base>`. Record task, branch, worktree path in `docs/STATUS.md` as `in_progress`.
2. **Code**: spawn Coder with the §3.3 template. Wait for its report.
3. **QA**: spawn QA with the §3.4 template on the same worktree.
4. **Review**: spawn Reviewer with the §3.5 template (diff = `git -C <worktree> diff <base>...HEAD`).
5. **Decide**: merge-ready when QA = PASS and Reviewer has no `blocker`/`major` findings. Otherwise send the failing evidence and findings back to a **new** Coder (same worktree) as a fix task and repeat steps 3–5. Max **3 fix rounds**; after that the orchestrator either fixes it directly or splits the task smaller and records why in `DECISIONS.md`.
6. **Integrate**: orchestrator merges the task branch into the phase integration branch (`p1/integration` per repo, `p2/integration` for TradeViewer) or `main` when the task says "safe early merge". Re-run the repo's checks on the integration branch. Remove the worktree.
7. Update `docs/STATUS.md` to `done` with the merge commit.

Minor findings: the orchestrator decides; fix them in the next fix round if one happens anyway, else log them in `docs/FOLLOWUPS.md`.

### 3.2 Sizing and parallelism

- A Coder task should touch **≤ 12 files** and have a single checkable outcome. Bigger tasks are pre-split in this playbook; split further if a Coder fails twice.
- Run at most **3 Coders at once**, never two in the same file set. Parallel tasks always get separate worktrees.
- Give Coders the exact file list (from a quick grep the orchestrator runs first) and exact commands. Haiku does best with concrete instructions, examples of the target pattern, and the reason behind non-obvious rules.

### 3.3 Coder prompt template

```
You are the Coder for task <ID> "<title>" in the mattward.app consolidation.
Work ONLY in this worktree: <absolute path>  (branch <branch>, base <base>).

Read first: C:\Users\mattward\Code\mattward-platform\docs\SPEC.md sections <list>, and
PLAYBOOK.md task <ID>. Also read <repo>\AGENTS.md (or CLAUDE.md) and follow it.

Goal: <one paragraph>.
Files you own (create/edit only these): <list>.
Files to read for context: <list>.
Required behavior / steps: <numbered list copied from the task>.
Do not: push, merge, switch branches, touch production, read any .secrets or .env file,
edit files outside your list (if you must, stop and explain why in your report).

Done when ALL pass in the worktree: <exact commands>.
Commit on your branch with a short imperative message ending with
"Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>".

Report (final message, under 300 words): what you changed (files), commands run with
pass/fail, anything you could not do, any assumption you made.
```

### 3.4 QA prompt template

```
You are QA for task <ID> "<title>". Worktree: <absolute path>, branch <branch>, base <base>.
Read: SPEC.md <sections>, PLAYBOOK.md task <ID> (acceptance criteria), the Coder's report below.

1. Run every acceptance command; record exact pass/fail output (last 30 lines on failure).
2. Check each acceptance criterion one by one; for each say PASS/FAIL and the evidence.
3. Where a criterion has no test, add one (tests only; do not change product code).
   Commit test additions on the branch.
4. <UI tasks:> start the app locally and exercise <flows> with Playwright; save screenshots under
   <worktree>/qa-artifacts/ (gitignored) and reference them.
Do not push, merge, or touch production. Do not read .secrets or .env files.

Report: overall PASS or FAIL, a table of criteria with evidence, and for each FAIL the
smallest reproduction.
Coder report:
<paste>
```

### 3.5 Reviewer prompt template

```
You are the code Reviewer for task <ID> "<title>". Do not edit any file.
Worktree: <absolute path>. Review `git diff <base>...HEAD` in it.
Read: SPEC.md <sections>, PLAYBOOK.md task <ID>, the repo's AGENTS.md/CLAUDE.md.

Look for, in priority order: correctness bugs, security problems (auth bypass, cookie scope,
open redirects, secret exposure, SQL injection, RLS gaps, CSRF), data loss risks in migrations,
spec deviations, missing tests for risky logic, needless complexity.
Verify each finding against the code before reporting it.

Report a list, most severe first. Each item: severity (blocker | major | minor), file:line,
what is wrong, a concrete failure scenario, suggested fix. Say "No blocker or major findings"
explicitly when that is the case.
```

## 4. State files (orchestrator-owned, in `mattward-platform/docs/`)

- `STATUS.md`: one table row per task: ID, status (`todo | in_progress | qa | review | fix-N | done | blocked`), branch, worktree, merge commit, notes. Updated at every transition. On restart after a crash or context compaction, read this first and resume.
- `DECISIONS.md`: one line per decision made during the run (date, decision, reason).
- `BLOCKED.md`: things that need the owner, each with what was tried.
- `FOLLOWUPS.md`: minor findings and nice-to-haves left out.
- `REPORT.md`: final report (§11).

## 5. Environment facts

| Thing | Value |
|---|---|
| Workspace root | `C:\Users\mattward\Code` (launch the orchestrator here) |
| Repos | `DailyGameTracker` (github `0mattward/todaily`, branch `main`), `TradeViewer` (github `0mattward/dynastyff-trade-viewer`, branch `main`), new: `mattward-platform`, `mattward-app` |
| Shells | PowerShell 5.1 and Git Bash. Use Bash for anything that loads `.secrets/cutover.env` |
| Supabase CLI | `npx -y supabase@3.4.0 ...` (not installed globally). Needs `SUPABASE_ACCESS_TOKEN` for remote commands |
| Postgres tools | Not installed. Use `docker run --rm postgres:17 psql/pg_dump ...` or the Supabase Management API |
| Supabase org | `lvekilkeefggypzupjbj` (free plan, max 2 active projects) |
| Old projects | todaily `cvruvstftjwsanfbxfpd`; TradeViewer auth `ulpinnywqncihutsuvtq` |
| Management API | `https://api.supabase.com/v1`, header `Authorization: Bearer $SUPABASE_ACCESS_TOKEN`. Useful: `POST /projects/{ref}/database/query` `{"query": "..."}`; `PATCH /projects/{ref}/config/auth`; `PATCH /projects/{ref}/postgrest`; `POST /projects/{ref}/pause`; `GET /projects/{ref}/api-keys?reveal=true` |
| Vercel | CLI logged in, scope `13mjward-3928` (Hobby). Owns domain `mattward.app` (Vercel DNS) and project `todaily`. Use CLI (`vercel domains`, `vercel dns`, `vercel env`, `vercel link`, `vercel deploy`); the Vercel MCP does not see this scope's domains |
| Fly | CLI logged in. App `dynastyff-trade-viewer`, volume `data` at `/app/data`, secrets `RA_API_KEY`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SIGNUPS_ENABLED` |
| GitHub | `gh` logged in as `0mattward`, scopes `repo, workflow` |
| Resend | Domain `mattward.app` verified. SMTP: `smtp.resend.com:465`, user `resend`, password `$RESEND_SMTP_KEY` |
| Email codes locally | Local stack mail catcher (Mailpit) at the URL `npx supabase status` prints; read codes from its API `GET /api/v1/messages` |
| Codes in production tests | Never read a real inbox. Use the admin API: create the smoke user, then `auth.admin.generateLink({ type: "magiclink", email })` and use `properties.email_otp` in the browser |
| Cross-subdomain cookie tests locally | Playwright Chromium with `--host-resolver-rules=MAP *.mattward.test 127.0.0.1` and `COOKIE_DOMAIN=.mattward.test`; apps on different ports. No hosts-file edit needed |

## 6. Phase 0: bootstrap and research

### T0.0 Bootstrap (orchestrator, not delegated)

1. `git init` in `C:\Users\mattward\Code\mattward-platform`; `.gitignore` already lists `.secrets/`; confirm with `git check-ignore .secrets/cutover.env`.
2. Verify inputs: every variable in `.secrets/cutover.env` marked *required* is non-empty (test with `[ -n "$VAR" ]`, print only names of missing ones). Verify `SUPABASE_ACCESS_TOKEN` with `GET /v1/projects` (expect both old refs). Verify `docker info`, `vercel whoami`, `fly auth whoami`, `gh auth status`.
3. Generate and append to the secrets file: `NEW_DB_PASSWORD` (32 random alphanumerics), `DYNASTYFF_DB_PASSWORD` (32), `CRON_SECRET_DYNASTYFF` (48 hex). Use `openssl rand` or `node -e "crypto.randomBytes..."`.
4. Create GitHub repos: `gh repo create 0mattward/mattward-platform --<visibility from inputs> --source . --push` (after first commit), `gh repo create 0mattward/mattward-app --private`.
5. Create `docs/STATUS.md` with every task in this playbook as `todo`.
6. Confirm both app repos are clean on `main` (`git status --porcelain` empty). If not, stop: owner input #1 was not done.

### T0.1 Research: copying auth users with their IDs (delegated: Researcher)

Prompt goal: on two **local** stacks (or one stack, two schemas simulated), prove the procedure:
- Export from a source project via Management API `database/query`: `select to_jsonb(u) from auth.users u` and `auth.identities`.
- Insert into the target: which columns to copy (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, is_anonymous), which to set to `''` instead of NULL (GoTrue scans token columns as strings: `confirmation_token`, `recovery_token`, `email_change_token_new`, `email_change`, `email_change_token_current`, `reauthentication_token`, `phone_change`, `phone_change_token`), `encrypted_password` empty, `instance_id` = `'00000000-0000-0000-0000-000000000000'`.
- Identities: `provider = 'email'`, `provider_id = user id::text`, `identity_data = {"sub": id, "email": email, "email_verified": true}`.
- Prove a copied user can sign in with an email OTP on the target (Mailpit) and that `auth.uid()` equals the original id.
- Prove whether `set session_replication_role = replica` is permitted through the Management API query endpoint (to load todaily rows without firing triggers such as a new-user profile trigger); if not, give the alternative (disable specific triggers, or load in dependency order).
- Check whether todaily has a trigger on `auth.users` (grep its migrations) and how loading interacts with it.
Deliverable: `mattward-platform/docs/research/auth-copy.md` with exact SQL and a sample script. QA and Review are not required; the orchestrator reads it critically and reuses it in T1.7.

## 7. Phase 1 tasks

Dependency graph: `T1.1 → (T1.3, T1.4, T1.6)`, `T1.3 → T1.4`, `T0.1 + T1.3 → T1.7`, `T1.2` independent, `T1.5` with T1.3. All of `T1.1–T1.7` → `T1.8 rehearsal` → `C1–C12 cutover`.
Start in parallel: **T1.1, T1.2, T0.1**. Then T1.3 and T1.6 in parallel, then T1.4, T1.5, T1.7.

### T1.1 Platform repo scaffold + `@mattward/auth` (delegated)

Repo `mattward-platform`, branch `p1/scaffold` from `main` (empty initial commit first). Safe early merge to `main`.
Files: `package.json` (npm workspaces: `packages/*`), `tsconfig.base.json`, `packages/auth/{package.json,tsconfig.json,src/*.ts,src/*.test.ts,README.md}`, `supabase/config.toml` (via `npx supabase init`, then edit), `.github/workflows/ci.yml`, `README.md`.
Steps:
1. `packages/auth` exports (TypeScript source, `"type": "module"`, `"main"`/`"exports"` pointing at compiled `dist/` built by a `prepare` script so git installs build automatically; peer deps `@supabase/ssr ^0.12`, `@supabase/supabase-js ^2.119`, `next >=15`):
   - `getCookieOptions({ cookieDomain, secure })` → `{ domain: cookieDomain || undefined, path: "/", sameSite: "lax", secure, httpOnly: false? }` (match `@supabase/ssr` defaults; do not set httpOnly, the browser client reads the cookie).
   - `createAppServerClient({ url, key, cookies, cookieDomain, secure, schema? })` wrapping `createServerClient` with `cookieOptions` and the `getAll`/`setAll` adapter for `next/headers` cookies; `createAppBrowserClient(...)` wrapping `createBrowserClient` with the same `cookieOptions`; `updateSession(request, response, opts)` middleware helper.
   - `sendCode(client, email, { createUser })` → `signInWithOtp({ email, options: { shouldCreateUser: createUser } })`; `verifyCode(client, email, token)` → `verifyOtp({ email, token, type: "email" })`.
   - `safeNextPath(next, { allowedHosts })`: returns a same-origin path (`/x`, not `//x`, no backslashes, no control chars) or an absolute `https://` URL whose host is exactly `mattward.app` or ends with `.mattward.app` (configurable list for tests, e.g. `mattward.test`); else `"/"`.
   - `OTP_LENGTH = 6`, `OTP_EXPIRY_SECONDS = 600`, `readAuthEnv(env)` validating `SUPABASE_URL`, key, optional `COOKIE_DOMAIN` (must start with `.`).
2. Unit tests (vitest) for `safeNextPath` (≥ 15 cases including `//evil.com`, `/\\evil.com`, `https://mattward.app.evil.com`, `javascript:`), `getCookieOptions`, `readAuthEnv`.
3. CI: on PR and push: `npm ci`, `npm test -w packages/auth`, typecheck, and a job that runs `npx supabase start` + `npx supabase db reset` (copy the port-reservation step from `DailyGameTracker/.github/workflows/ci.yml`).
4. Distribution, per owner input #6 (`PLATFORM_REPO_VISIBILITY` in the secrets file):
   - `public`: `scripts/release-auth.sh <ver>` runs `git subtree split --prefix packages/auth -b auth-release` and pushes tag `auth-v<ver>` pointing at that split commit, so the tag's root is the package. Apps depend on the tag tarball `"@mattward/auth": "https://github.com/0mattward/mattward-platform/archive/refs/tags/auth-v<ver>.tar.gz"` (decided in the run: npm 12 refuses git dependencies by default). The package ships compiled `dist/` in the split (build before split) so installs need no build step.
   - `private`: no git dependency (Vercel builds could not fetch it). `scripts/sync-auth.mjs <app repo path>` copies `packages/auth/src/*.ts` (no tests) into `<app>/src/lib/mattward-auth/` with a header comment "Generated from mattward-platform packages/auth vX. Do not edit here." Apps import from `@/lib/mattward-auth`.
   The Coder documents the method in `packages/auth/README.md` and proves it in a scratch Next 15 and a scratch Next 16 app under `%TEMP%` (install or sync, then `tsc --noEmit`).
Acceptance: tests pass; scratch apps on Next 15 and 16 consume the package by the chosen method and `tsc --noEmit` passes; for `public`, tag `auth-v0.1.0` pushed (orchestrator pushes after review).

### T1.2 Homepage `mattward-app` (delegated; independent)

Repo `mattward-app` (new), branch `p1/homepage`. Merge to `main` when done (no Vercel project yet, so no deploy).
1. `npx create-next-app@16` (TypeScript, App Router, Tailwind, ESLint, `src/`), Node 22, `"engines"`.
2. `src/content/projects.ts`: typed `Project { slug, name, tagline, description, url, stack: string[], status: "live" | "beta", repoUrl?: string, image?: string }` with todaily ("Track daily puzzle game results with friends and groups") and DynastyFF Trade Viewer ("Full trade and waiver history for Sleeper dynasty leagues, with trade values"); the orchestrator gives the Coder the final wording from owner input #8 or these defaults. `src/content/profile.ts`: `{ name: "Matt Ward", headline, intro, links: {} }` with optional links hidden when unset (D20).
3. Pages: `/` (header with name and headline, short intro, project cards grid linking to each app's URL, footer with year). `not-found`. No auth, no Supabase, fully static (`export const dynamic = "force-static"`).
4. Design: clean, typographic, light/dark via `prefers-color-scheme` with CSS variables, WCAG AA contrast, visible focus rings, responsive to 320 px, no layout shift, system font stack or one Google font via `next/font`.
5. Metadata: title, description, canonical `https://mattward.app`, Open Graph + Twitter card, generated OG image (`opengraph-image.tsx`), `robots.ts`, `sitemap.ts`, favicon/icon.
6. Security headers in `next.config.ts` (same set as TradeViewer: nosniff, frame DENY, referrer policy, no `X-Powered-By`) and a static CSP.
7. `vercel.json`: `{"regions": ["cle1"]}`.
Acceptance: lint, typecheck, build pass; QA runs Lighthouse (`npx lighthouse` against `npm start`, mobile preset) ≥ 95 in performance, accessibility, best practices, SEO, and Playwright checks: every card link points at the right URL, page renders at 375 px and 1280 px, dark mode screenshots.
Deploy is done by the orchestrator in C11.

### T1.3 Migrations and local stack (delegated)

Repo `mattward-platform`, branch `p1/migrations` from `main` after T1.1.
1. Read every file in `DailyGameTracker/supabase/migrations/` (8 files) and `DailyGameTracker/supabase/config.toml`, `seed.sql`, `templates/code.html`, and `TradeViewer/docs/supabase/delete_own_account.sql`.
2. Write new migrations in `mattward-platform/supabase/migrations/` (new timestamps starting `20261201000000`):
   - `…000_schemas.sql`: `create schema todaily; create schema dynastyff; create schema core;` grants: `usage on schema todaily to anon, authenticated, service_role`; default privileges matching what Supabase grants on `public` for tables/functions/sequences in `todaily`; `dynastyff` gets **no** grants to `anon`/`authenticated`.
   - `…100_todaily.sql` onward: todaily's schema translated so every object lives in `todaily`: tables, types, functions, triggers, RLS policies, indexes. Replace every `public.` reference; set `search_path = todaily, pg_temp` (or `''` with fully-qualified names) on every function, especially `security definer` ones. Triggers on `auth.users` (if any) call `todaily.` functions.
   - `…900_shared.sql`: `public.delete_own_account()` security definer, `search_path = ''`, deletes `auth.users where id = auth.uid()`; `revoke all on function ... from public, anon; grant execute ... to authenticated`. Confirm every todaily table that references users has `on delete cascade` to `auth.users` (or via `todaily.profiles`); add it where missing.
3. `config.toml`: `project_id = "mattward-platform"`; `[api] schemas = ["public", "graphql_public", "todaily"]`, `extra_search_path = ["public", "extensions"]`; `[auth]` `site_url = "http://localhost:3000"`, `additional_redirect_urls` for ports 3000–3002 and `*.mattward.test`; `[auth.email]` `otp_length = 6`, `otp_expiry = 600`, `enable_confirmations = true`; `[auth.email.template.confirmation]` and `[auth.email.template.magic_link]` → `./supabase/templates/code.html`, subject "Your mattward.app sign-in code".
4. `templates/code.html`: generic: "Your mattward.app sign-in code is **{{ .Token }}**. It expires in 10 minutes. If you didn't ask for it, ignore this email." No links, no app name.
5. `seed.sql`: port todaily's seed into `todaily.` (games catalog etc.).
6. Prove with todaily's own DB tests: in a worktree of `DailyGameTracker` on a scratch branch (never merged), point `tests/db` at the platform stack and the `todaily` schema (env or a one-line client option) and run `npm run test:db`. Report which tests needed which change; T1.4 makes those changes for real.
Acceptance: `npx supabase db reset` clean twice in a row; `select count(*) from information_schema.tables where table_schema='public'` = 0; todaily DB tests pass against it (with the scratch change); Supabase advisors via `npx supabase db lint` show no errors.

### T1.4 todaily on the shared platform (delegated, 2 sub-tasks)

Repo `DailyGameTracker`, read its `AGENTS.md` and `docs/` first.

**T1.4a Maintenance mode** (safe early merge to `main`): env `MAINTENANCE_MODE=1` → middleware/proxy returns a 503 page ("todaily is being upgraded, back in a few minutes") for every route except static assets, and cron routes return 503 too. Unit test + e2e. Merge to `main` (deploys with flag off; verify production still works by loading `https://todaily.mattward.app`).

**T1.4b Shared auth + `todaily` schema** (branch `p1/integration`; merged only at C8):
1. Consume `@mattward/auth` by the T1.1 method (git dependency or synced copy). Replace local cookie/session client code in `src/server/supabase/*` (and middleware/proxy) with the package wrappers, passing `schema: "todaily"` and `COOKIE_DOMAIN`.
2. Every `.from(...)`/`.rpc(...)` now targets `todaily` through the client option; grep for any explicit `public` usage and for `schema(` calls.
3. `db:*` scripts: `db:start`/`db:stop`/`db:reset`/`db:status` run `npx supabase ... --workdir ../mattward-platform`; `db:types` → `npx supabase gen types typescript --local --schema todaily --workdir ../mattward-platform > src/server/supabase/database.types.ts`. `scripts/write-env-local.mjs` reads status from the platform workdir. Remove `DailyGameTracker/supabase/migrations` and `seed.sql` (keep a `supabase/README.md` pointing to the platform repo).
4. CI: checkout `0mattward/mattward-platform` next to the repo and start the stack from there. Public: plain `actions/checkout` with `repository:` and `path:`. Private: same with `token: ${{ secrets.PLATFORM_READ_TOKEN }}`; the orchestrator sets that secret with `gh secret set PLATFORM_READ_TOKEN -R 0mattward/todaily` (and `-R 0mattward/dynastyff-trade-viewer` in Phase 2) from `PLATFORM_READ_TOKEN` in the secrets file.
5. Sign-in email wording in the app UI ("we sent a code to …") stays; any place that says the email comes from "todaily" changes to "mattward.app".
6. Account deletion (if todaily has one): uses `public.delete_own_account()` and the page says it removes the account from all mattward.app apps (D14). If todaily has none, add nothing.
7. `.env.example`: add `COOKIE_DOMAIN` (blank locally, `.mattward.app` in production).
Acceptance: `npm run check`, `npm run test:db`, `npm run test:e2e` pass against the platform stack; QA also runs a two-app cookie test after T1.6 (see T1.8).

### T1.5 Production auth configuration script (delegated, small)

Repo `mattward-platform`, branch `p1/auth-config`. Safe early merge.
`scripts/configure-auth.sh <project-ref>`: loads `.secrets/cutover.env`; `PATCH /v1/projects/{ref}/config/auth` with: `site_url=https://mattward.app`; `uri_allow_list=https://mattward.app/**,https://todaily.mattward.app/**,https://dynastyff.mattward.app/**,https://*-13mjward-3928.vercel.app/**`; `mailer_otp_length=6`; `mailer_otp_exp=600`; `external_email_enabled=true`; `mailer_autoconfirm=false`; `disable_signup=false`; SMTP (`smtp_host=smtp.resend.com`, `smtp_port=465`, `smtp_user=resend`, `smtp_pass=$RESEND_SMTP_KEY`, `smtp_admin_email=login@mattward.app`, `smtp_sender_name=mattward.app`); `mailer_subjects_confirmation` and `mailer_subjects_magic_link` = "Your mattward.app sign-in code"; `mailer_templates_confirmation_content` and `mailer_templates_magic_link_content` = contents of `supabase/templates/code.html`; `rate_limit_email_sent=60`. Then `PATCH /v1/projects/{ref}/postgrest` `{"db_schema": "public,graphql_public,todaily"}`. Then `GET` both and diff the relevant keys against the intended values, printing key names only (never `smtp_pass`). `--dry-run` prints the JSON with `smtp_pass` redacted.
Acceptance: `--dry-run` output reviewed; `shellcheck` clean; Reviewer confirms no secret can reach stdout.

### T1.6 TradeViewer: code-only auth on the shared project (delegated, 3 sub-tasks)

Repo `TradeViewer`. Follow its `AGENTS.md` strictly (checks, specs mirror rules). Record the change as `specs/features/active features/FEAT-028-shared-mattward-accounts.md` (+ index rows).

**T1.6a Maintenance mode + user-ID remap on startup** (safe early merge to `main`, deploys to Fly with both off):
- `MAINTENANCE_MODE=1`: middleware returns 503 page for pages and `{ error }` 503 for `/api/*`; background syncs/backfills do not start; on startup run `PRAGMA wal_checkpoint(TRUNCATE)`.
- `USER_ID_REMAP` env (JSON object `{ "<old uuid>": "<new uuid>" }`): in `openDb`, after migrations, apply once per distinct map (meta key `remap:<sha256 of canonical JSON>`) inside one transaction to every user-keyed column (find them all: `grep -n "user_id\|custom_user_id" src/lib/db/schemaSql.ts src/lib/db/*.ts`; at least `user_leagues`, `sync_runs`, `sync_run_watchers`, `user_league_settings`, `transactions.custom_user_id`, `feedback`, `usage_events`, `user_sync_log`, `user_custom_trade_log`). Handle primary-key collisions (target already has a row) by keeping the target's row. Log counts per table with prefix `[remap]`. Validate UUID shapes; invalid JSON logs an error and changes nothing.
- Tests with `openDb(":memory:")`.

**T1.6b Code-only sign-in** (branch `p1/integration`):
- Use `@mattward/auth`. `/login`: email → "Send code" → 6-digit code field → verify → redirect to `safeNextPath(next)`. "Send a new code" with the existing attempt limits. `/signup`: same flow with `shouldCreateUser: true`, gated by `SIGNUPS_ENABLED` and `reserveSignup`/`releaseSignup`, non-enumerating answers kept. Without `SIGNUPS_ENABLED`, `/login` uses `shouldCreateUser: false`.
- Remove: `/auth/confirm`, `/auth/update-password`, `/auth/forgot-password`, `/auth/callback` if only used for links (keep if the code exchange is still used, it is not with OTP), `pw_fresh`/`freshKey`, `currentPassword.ts`, password parts of `authForms.ts`/`authMessages.ts`, "Change password" header link, related tests. Keep `/auth/signout` (POST) using global sign-out.
- Account deletion `/account/delete`: confirm by typing `DELETE` **and** a fresh 6-digit code sent to the account email (verify with `verifyOtp` before deleting); then local data, then `rpc("delete_own_account")` (now `public.delete_own_account` on the shared project). Page text: deletes the account on all mattward.app apps.
- Cookies: pass `COOKIE_DOMAIN`; keep Secure cookies when `APP_URL` is https. CSP `connect-src` unchanged (server-side auth). `next` targets on other mattward.app hosts allowed via `safeNextPath`.
- Privacy policy text (`src/lib/client/privacy.ts`) and `PRIVACY_UPDATED`: account is shared across mattward.app apps; email codes instead of passwords.

**T1.6c Retire `AUTH_DISABLED`** (branch `p1/integration`, after T1.6b): remove the flag, `accountKey("")` paths, `userId: null` unscoped branches and their tests, `setAuthModeForTests` modes that only existed for it. Vitest keeps using `setAuthVerifier` with a fake user. Update README/AGENTS.md (Configuration table, auth routes paragraph, testing conventions).
Acceptance (each sub-task): `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`. T1.6b QA: with the platform stack running and `SUPABASE_URL`/`SUPABASE_ANON_KEY` pointing at it, Playwright signs in with a code read from Mailpit, signs out, signs up a new address, deletes it.

### T1.7 Cutover scripts (delegated)

Repo `mattward-platform`, branch `p1/cutover-scripts`. Safe early merge. Uses T0.1's findings. Node scripts (TypeScript via `tsx`) under `scripts/cutover/`, all reading `.secrets/cutover.env` through `dotenv` with an explicit path, all printing counts and IDs only (never emails in stdout; write detail files under `.secrets/dumps/`).
1. `export.ts --source todaily|dynastyff --out .secrets/dumps/<name>/`: via Management API query: `auth.users`, `auth.identities` (both sources); todaily only: every table in `public` as JSON arrays, plus sequence values. Writes `manifest.json` with row counts.
2. `merge-users.ts --todaily <dir> --dynastyff <dir> --out .secrets/dumps/merge/`: matches by `lower(email)`; expects exactly one overlap (the owner's address, value from `OWNER_EMAIL` in the secrets file) and **fails** on any other overlap or on duplicate emails within a source; produces `users.json` (todaily users + non-overlapping dynastyff users with original IDs; for the overlap keep todaily's row, `created_at` = the earlier of the two), `identities.json`, and `id_map.json` (`{ "<dynastyff id>": "<todaily id>" }`, one entry).
3. `import.ts --target <ref> --merge <dir> --todaily <dir>`: inserts users and identities (T0.1 SQL), then todaily tables into `todaily.*` in FK order in one transaction using the T0.1 trigger strategy; resets sequences; verifies counts equal the manifests; prints a table of counts.
4. A local rehearsal mode `--local` for 1–3 against the local stack (source = a locally seeded copy of the real dumps loaded into a scratch stack schema, or synthetic data shaped like them).
5. `docs/RUNBOOK.md`: the C1–C12 steps from PLAYBOOK §8 with the exact commands for this repo.
Acceptance: unit tests for matching logic (overlap, no overlap, unexpected overlap → fail, case differences); a local rehearsal round-trips synthetic data with equal counts; Reviewer checks no PII reaches stdout.

### T1.8 Integration rehearsal (orchestrator + QA)

1. Merge all Phase 1 task branches into each repo's `p1/integration` (todaily, TradeViewer) and `main` (platform). Run each repo's checks.
2. Rehearse C3–C9 locally: platform stack up; run `export` against the **real** old projects (read-only, allowed), `merge-users`, `import --local` into the local stack; confirm the owner's account appears once.
3. QA (Sonnet) cross-app test: todaily on `http://todaily.mattward.test:3001`, TradeViewer on `http://dynastyff.mattward.test:3002`, both with `COOKIE_DOMAIN=.mattward.test`, Chromium host-resolver flag. Sign in on todaily with a Mailpit code → open dynastyff → already signed in → sign out on dynastyff → todaily signed out. Delete-account flow on dynastyff removes the user's todaily rows (cascade). Screenshots in `qa-artifacts/`.
4. Reviewer (Opus) reviews the full Phase 1 diff of each repo (`main...p1/integration`) for cross-task issues.
Gate: all green → cutover. Otherwise fix loop.

## 8. Phase 1 cutover (orchestrator only, runbook)

Time: start any time after T1.8 passes (owner input #9 may restrict hours). Expected outage: todaily ~20–40 min (maintenance page), TradeViewer sign-in ~30–60 min.

- **C1 Preflight.** All T1 tasks `done`; secrets complete; `GET /v1/projects` shows 2 active; `vercel whoami`, `fly auth whoami`; record start time in STATUS.
- **C2 todaily maintenance on.** `vercel env add MAINTENANCE_MODE production` (value `1`), `vercel redeploy <current production deployment url> --prod` (find it with `vercel ls todaily --prod`). Verify `curl -s -o /dev/null -w "%{http_code}" https://todaily.mattward.app` = 503. TradeViewer: `fly secrets set MAINTENANCE_MODE=1 -a dynastyff-trade-viewer`; verify `/login` = 503.
- **C3 Export.** `export.ts --source todaily` and `--source dynastyff`. Check manifests are non-empty and match the live counts.
- **C4 Pause TradeViewer's project.** `POST /v1/projects/ulpinnywqncihutsuvtq/pause` (or Supabase MCP `pause_project`). Poll until `INACTIVE`/paused.
- **C5 Create `mattward-app`.** `npx supabase projects create mattward-app --org-id lvekilkeefggypzupjbj --region us-east-2 --db-password "$NEW_DB_PASSWORD"` (or MCP `get_cost` + `confirm_cost` + `create_project`, cost must be $0). Poll until `ACTIVE_HEALTHY`. Append `NEW_PROJECT_REF`, `NEW_SUPABASE_URL`, `NEW_PUBLISHABLE_KEY`, `NEW_SECRET_KEY` (from `GET /v1/projects/{ref}/api-keys?reveal=true`) to the secrets file. Record the ref (not keys) in STATUS and SPEC §2.
- **C6 Schema + config.** `npx supabase link --project-ref $NEW_PROJECT_REF -p "$NEW_DB_PASSWORD"` in mattward-platform; `npx supabase db push`; `scripts/configure-auth.sh $NEW_PROJECT_REF`; verify diff clean. Enable extensions needed later only in Phase 2.
- **C7 Import.** `merge-users.ts`, then `import.ts --target $NEW_PROJECT_REF`. Counts must match exactly; else rollback R1.
- **C8 todaily cutover.** Set Production env on the `todaily` Vercel project: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `COOKIE_DOMAIN=.mattward.app` (`vercel env rm` + `vercel env add`, values piped from the secrets file with `printf '%s' "$VAR" | vercel env add NAME production`). Merge `p1/integration` → `main` in DailyGameTracker, push (Vercel builds with the new env). Wait for the deployment `READY`. Then `vercel env rm MAINTENANCE_MODE production` and `vercel redeploy <new prod url> --prod`.
- **C9 TradeViewer cutover.** `fly secrets set --stage -a dynastyff-trade-viewer SUPABASE_URL=… SUPABASE_ANON_KEY=… COOKIE_DOMAIN=.mattward.app USER_ID_REMAP='<id_map.json>'` (values via the secrets file), then `fly secrets unset --stage MAINTENANCE_MODE`. Merge `p1/integration` → `main` in TradeViewer, push; CI deploys with the staged secrets. Check `fly logs` for `[remap]` counts. Then `fly secrets unset USER_ID_REMAP` (restart; the remap is idempotent anyway).
- **C10 Production smoke test.** With `NEW_SECRET_KEY`, create `smoke-<yyyymmdd>@mattward.app` (`email_confirm: true`), get its `email_otp` via `generateLink`. Playwright (real Chromium, production URLs): sign in on todaily with the code → open `https://dynastyff.mattward.app` → signed in → add nothing → sign out on dynastyff → todaily shows signed out. Confirm `https://todaily.mattward.app` and `https://dynastyff.mattward.app` both return 200 for signed-out pages. Then delete the smoke user (authorized). Check Vercel and Fly logs for errors for 15 minutes.
- **C11 Homepage live.** `vercel link` mattward-app as new project `mattward-app` in scope `13mjward-3928`, connect its GitHub repo (`vercel git connect`), `vercel deploy --prod`, `vercel domains add mattward.app` and `www.mattward.app` to it, set `www` → apex redirect (project domain settings via `vercel domains` / API). Verify `https://mattward.app` 200 and `https://www.mattward.app` 308 to apex. (This step may also run any time before C1.)
- **C12 Retire old todaily project.** After 1 hour with no errors: pause `cvruvstftjwsanfbxfpd`. Update SPEC §2 (now-current state), STATUS, push notification "Phase 1 live".

**Rollback R1** (any failure in C5–C9): first pause the new project (`POST /v1/projects/$NEW_PROJECT_REF/pause`, poll until paused; the free plan allows only 2 active projects and the old todaily project is still active), then restore project `ulpinnywqncihutsuvtq` (`POST /v1/projects/{ref}/restore`), revert Vercel env to the old values (kept in the secrets file as `OLD_TODAILY_*`, captured in C1 with `vercel env pull` to `.secrets/dumps/todaily.env.production`), `git revert` the merge on todaily/TradeViewer `main` if pushed, `fly secrets set` back to old values (owner input #4 provides `OLD_TV_SUPABASE_ANON_KEY`; the URL is `https://ulpinnywqncihutsuvtq.supabase.co`), maintenance off. The new project stays paused; it holds no live writes. Do not apply an inverse USER_ID_REMAP: the one remapped user sees no TradeViewer leagues during a rollback (nothing is lost); if an inverse map was applied, delete meta `remap:<hash>` before a re-cutover. Write what failed in BLOCKED.md and stop.

## 9. Phase 2 tasks (TradeViewer to Postgres, off Fly)

All TradeViewer work on `p2/integration` (base: `main` after Phase 1). Platform migrations on `p2/*` branches merged to platform `main` but **pushed to production only at D6**. Order: T2.1 → T2.2a → (T2.2b–e sequential commits on one branch, see below) → T2.2f; T2.3a after T2.1 in parallel with T2.2; T2.3b/c after T2.2b; T2.4 after T2.2a; T2.5 after T2.1; T2.6 last.

Haiku-specific guidance for the port: give each Coder 2–3 before/after examples of the conversion pattern from T2.2a's foundation, the list of functions to convert, and the rule "keep SQL semantics identical; if a SQLite construct has no direct equivalent, stop and report rather than guess."

### T2.1 `dynastyff` schema (delegated)

Repo `mattward-platform`, branch `p2/schema`.
1. Inputs: `TradeViewer/src/lib/db/schemaSql.ts`, every `migrate*` function in `src/lib/db/index.ts` (the final shape after all migrations is what matters), and a real copy of the SQLite schema: `sqlite3`-free extraction via a one-off `tsx` script using better-sqlite3 on a **copy** of `TradeViewer/data/app.db` (`select sql from sqlite_master`).
2. Translate to `supabase/migrations/2026120200xxxx_dynastyff_*.sql`: `INTEGER` ms timestamps → `bigint`; `INTEGER PRIMARY KEY` → `bigint generated by default as identity` only where the code relies on autoincrement, else keep explicit keys; `TEXT` JSON → `jsonb` only where the code queries inside it with SQL JSON functions, else `text` (keeps byte-identical round trips for golden tests); booleans stored as 0/1 stay `smallint`; `WITHOUT ROWID`/collations dropped; views translated; every index; FKs as in SQLite; user-keyed columns `uuid references auth.users(id) on delete cascade` except `sync_runs.user_id` (`on delete set null`, matches current behavior).
3. Role: `create role dynastyff_app login password` set by the orchestrator later (migration creates it `nologin`; C/D step sets password and `login`); `grant usage on schema dynastyff`, DML on all tables, usage on sequences; `alter role dynastyff_app set search_path = dynastyff`. RLS enabled on every table, no policies.
4. Queue objects (for T2.3): `create extension if not exists pgmq; select pgmq.create('dynastyff_sync'); select pgmq.create('dynastyff_values');` grants for `dynastyff_app` on the pgmq functions it calls.
5. A mapping doc `docs/research/dynastyff-schema-map.md`: one row per SQLite table → Postgres table with column type changes.
Acceptance: `db reset` clean; QA loads a copy of the real SQLite DB into the local stack using a throwaway loader and checks every table's row count (proves types fit; T2.5 writes the real loader).

### T2.2 Data layer port (delegated in sub-tasks, one branch, sequential)

**T2.2a Foundation**: `postgres` (postgres.js) dependency; `src/lib/db/pg.ts` with `getSql()` (singleton on `globalThis`, `DATABASE_URL`, `prepare: false`, `max: 5` in serverless, `idle_timeout: 20`), `withTx(fn)` wrapper over `sql.begin`; test harness `tests/pg/setup.ts`: requires the local platform stack, connects as `dynastyff_app` (password from a local-only env set by `tests/pg/env.ts` reading `npx supabase status`, local default password set by `seed.sql`), truncates all `dynastyff` tables before each test file; vitest projects: `unit` (no DB) and `db` (single fork, `fileParallelism: false`). Convert `openDb`'s responsibilities: schema now owned by migrations; startup tasks (archive seed import, valuation stamp recompute, normalizers, owner inference, pruning) become functions in `src/lib/maintenance/*.ts` run by the job worker (T2.3) as one-off/periodic jobs. Provide 3 worked examples converting real functions from `access.ts`. Remove nothing else yet; better-sqlite3 code coexists until T2.2f.
**T2.2b** `src/lib/db/{access,limits,settings,signups,feedback,usage,accountDeletion,customTrades}.ts` + their tests.
**T2.2c** `src/lib/db/queries.ts`, `src/lib/analysis/load.ts` + tests (`txVisibilitySql` must keep identical semantics; QA compares query results between SQLite and Postgres for the fixture league on every API filter combination listed in AGENTS.md).
**T2.2d** `src/lib/values/*` storage and compute (`store`, `compute`, `realCompute`, `refresh`, `backfill` storage parts, `timeline`) + tests; `tests/feat016.unchanged.test.ts` must pass **without regenerating the golden file**.
**T2.2e** `src/lib/sync/*` storage parts + tests (the job split is T2.3b).
**T2.2f** Callers and removal: route handlers, `src/lib/server/prefetch.ts`, pages; remove better-sqlite3, `DATABASE_PATH`, SQLite migrations, Docker-only bits that relied on them; update AGENTS.md (stack, layout, commands, testing conventions, schema-change rule now "add a migration in mattward-platform").
Each sub-task: Coder → QA → Reviewer per §3.1; commits land on `p2/integration` in order. Full-suite green is required only from T2.2f; earlier sub-tasks must keep their own module tests green and `tsc` errors limited to not-yet-converted callers (QA lists them).

### T2.3 Jobs on pgmq + pg_cron (delegated, 3 sub-tasks)

**T2.3a Worker infrastructure** (platform `p2/jobs` + TradeViewer `p2/integration`): migration enabling `pg_cron`, `pg_net`; `dynastyff.jobs_config` read from Vault secrets `dynastyff_tick_url` and `dynastyff_cron_secret`; cron job `dynastyff-tick` every minute: `select net.http_post(url := (select decrypted_secret from vault.decrypted_secrets where name='dynastyff_tick_url'), headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret ... 'dynastyff_cron_secret')), timeout_milliseconds := 5000)`. Route `src/app/api/jobs/tick/route.ts`: constant-time bearer check against `CRON_SECRET`; `export const maxDuration = 60`; `pg_try_advisory_lock(hashtext('dynastyff_tick'))` on a dedicated connection; loop: read from `dynastyff_sync` then `dynastyff_values` with visibility timeout 120 s, dispatch by `kind`, `pgmq.delete` on success, `pgmq.archive` after 5 failed attempts with error stored; stop at 45 s elapsed; release lock; respond JSON summary. Middleware: `/api/jobs/tick` exempt from session auth and origin check, nothing else.
**T2.3b Sync as resumable steps**: `runSync` becomes a state machine stored on `sync_runs` (`phase`, `cursor` jsonb): chain walk → per-season steps (league, users, rosters, transactions per week, drafts, matchups per week, bracket) → postprocess → values phase. Each step ≤ ~10 Sleeper requests and idempotent; after a step the worker enqueues the next message. `POST /api/leagues` and `/refresh` create the run, enqueue, and trigger one tick with `after(() => fetch(tickUrl, { headers }))`. Keep the API contract and `SyncRunView` unchanged. Tests: fixture league sync completes by repeatedly calling the tick handler in-process; equals the pre-port SQLite results (compare `getLeagueDetail` and transaction pages).
**T2.3c Values and backfill jobs**: RosterAudit history downloads become `dynastyff_values` messages (one player/format each); pacing 1200 ms inside a tick; `dynastyff.ra_usage(day date primary key, count int)` enforces 5000/day; on 429 set `not_before` (message re-read later via visibility timeout = `Retry-After`); "fetch only during sync values phase or backfill, never on page load" rule kept. Maintenance jobs from T2.2a (`prune_usage` daily, `valuation_stamp_check` on deploy via a `maintenance` message enqueued by the tick when `meta` stamp differs).
Acceptance: QA runs two concurrent tick calls and shows only one works; a fixture sync + values backfill completes with the fake RA client; Reviewer checks the cron secret path and lock release on errors.

### T2.4 In-memory state to Postgres (delegated)

`src/lib/server/attempts.ts` and the `/api/usage` per-minute limiter → table `dynastyff.rate_events(bucket text, at bigint)` with index and a cleanup in the daily maintenance job; `clientAddress` uses `x-real-ip` / first `x-forwarded-for` hop on Vercel (document why the "last entry" rule changes: Vercel sets the header itself). Remove `Fly-Client-IP`. Acceptance: tests simulate two app instances sharing the DB and prove limits hold across them.

### T2.5 SQLite → Postgres data loader (delegated)

Repo `mattward-platform`, `scripts/cutover/load-dynastyff.ts --sqlite <copy of app.db> --target local|prod`: reads every table with better-sqlite3 (read-only), writes with postgres.js `COPY ... FROM STDIN` (or batched inserts of 1,000) in FK order inside one transaction per table group, converts types per the T2.1 map, resets identity sequences, then compares row counts and 5 random rows per table. Refuses `prod` unless the target `dynastyff` tables are empty. Never prints row contents. Acceptance: local run against a copy of the real `data/app.db` passes all comparisons; QA then runs TradeViewer `p2/integration` against the loaded local DB and checks the owner's leagues render the same trade counts and totals as the SQLite version (screenshots side by side).

### T2.6 Vercel deployment config for TradeViewer (delegated, small)

`vercel.json` (`regions: ["cle1"]`, `functions` maxDuration for `api/jobs/tick`), CI workflow: remove the Fly `deploy` job and `FLY_API_TOKEN` usage (keep `checks`, add the platform-stack DB test job like todaily's), delete `fly.toml`, `Dockerfile`, `.dockerignore`, `docker-compose.yml`; rewrite `docs/deployment.md` for Vercel + shared Supabase; CSP unchanged except anything Fly-specific; README updated. Acceptance: `npm run build` passes; `vercel build` locally passes.

### T2.7 Phase 2 rehearsal (orchestrator + QA + Reviewer)

Full local run: platform stack with all migrations; load a fresh copy of the real SQLite via T2.5; run TradeViewer from `p2/integration` with `next start`; local cron simulation (`curl` the tick route every minute for 10 minutes, or the real `pg_cron` hitting `http://host.docker.internal:3000/api/jobs/tick`); trigger a refresh of one real league in fixture-free mode **only if** owner input #10 allows real Sleeper/RosterAudit calls from local runs; else fixture mode. QA Playwright pass over every UI route in AGENTS.md "UI routes". Reviewer on `main...p2/integration`. Gate: green → D-steps.

## 10. Phase 2 cutover (orchestrator only, runbook)

- **D1 Preflight.** Phase 2 tasks done; `dynastyff_app` password ready; platform `main` contains Phase 2 migrations not yet pushed.
- **D2 Vercel project.** `vercel link` TradeViewer as new project `dynastyff` (scope `13mjward-3928`), `vercel git connect`. Production env: `DATABASE_URL` = transaction pooler URL for `dynastyff_app` (`postgres://dynastyff_app.<ref>:<pw>@aws-0-us-east-2.pooler.supabase.com:6543/postgres`, take the exact host from `GET /v1/projects/{ref}/config/database/pooler`), `SUPABASE_URL`, `SUPABASE_ANON_KEY` (publishable), `COOKIE_DOMAIN=.mattward.app`, `APP_URL=https://dynastyff.mattward.app`, `RA_API_KEY`, `CRON_SECRET=$CRON_SECRET_DYNASTYFF`, `SIGNUPS_ENABLED=1`. Do not add the domain yet.
- **D3 Migrations to production.** `npx supabase db push` (Phase 2 migrations); `alter role dynastyff_app with login password '<pw>'` via Management API; Vault: `select vault.create_secret('https://dynastyff.mattward.app/api/jobs/tick','dynastyff_tick_url'); select vault.create_secret('<CRON_SECRET>','dynastyff_cron_secret');` The cron job runs but the URL still points at Fly, which returns 404/503 for that path; harmless.
- **D4 Maintenance on Fly.** `fly secrets set MAINTENANCE_MODE=1` (stops new syncs, checkpoints WAL). Wait until no `sync_runs` row is `running` (check with `fly ssh console -C` and a read-only node one-liner, or wait 15 minutes).
- **D5 Snapshot.** `fly ssh sftp get /app/data/app.db .secrets/dumps/app-<timestamp>.db` (and `-wal` if non-empty; after the checkpoint it should be empty). Keep it as the final backup.
- **D6 Load.** `load-dynastyff.ts --sqlite <snapshot> --target prod`. All comparisons must pass, else stop (Fly is still the live system; turn maintenance off and record).
- **D7 Deploy.** Merge TradeViewer `p2/integration` → `main`, push (CI no longer deploys to Fly). Vercel builds production. Test on the `*.vercel.app` URL: sign-in with a smoke user (C10 method) works, the owner's leagues load (as the smoke user they will be empty: instead verify with SQL counts and one API call made with a smoke session after linking a league from the fixture-free list only if allowed; otherwise trust D6 comparisons).
- **D8 DNS switch.** `vercel dns ls mattward.app` → remove the `dynastyff` CNAME to Fly (`vercel dns rm <id>`), `vercel domains add dynastyff.mattward.app dynastyff` (Vercel adds the record in its own DNS). Wait for HTTPS 200 on `https://dynastyff.mattward.app/login` served by Vercel (`server: Vercel` header).
- **D9 Smoke test.** C10 flow across todaily ↔ dynastyff on production; trigger one league refresh with the smoke user on a public Sleeper league id from `TradeViewer/specs` examples if owner input #10 allows, and watch `sync_runs` reach `done` through cron ticks; check `dynastyff.ra_usage` increments sanely. Delete smoke user.
- **D10 Stop Fly.** `fly scale count 0 -a dynastyff-trade-viewer --yes` (reversible; do not destroy). Watch Vercel logs and `cron.job_run_details` for 1 hour.
- **D11 Report.** Update SPEC §2, STATUS, write REPORT.md, push notification "Phase 2 live".

**Rollback R2** (D6–D10): re-add the Fly CNAME (`vercel dns add mattward.app dynastyff CNAME dynastyff-trade-viewer.fly.dev`), remove the domain from the Vercel project, `fly scale count 1`, `fly secrets unset MAINTENANCE_MODE`. SQLite is unchanged since D5; writes made on Vercel in between are lost (acceptable in this window). Unschedule the cron job (`select cron.unschedule('dynastyff-tick')`).

## 11. Finish

`docs/REPORT.md`: what is live (URLs), every task with its merge commit, decisions taken during the run, follow-ups, and the **owner's remaining manual steps**:
1. After ~2 weeks stable: destroy the Fly app and volume (`fly apps destroy dynastyff-trade-viewer`), keep `.secrets/dumps/app-*.db` somewhere safe.
2. After ~90 days: delete the paused Supabase projects `cvruvstftjwsanfbxfpd` and `ulpinnywqncihutsuvtq`.
3. Delete Resend keys `todaily-supabase`, `DynastyFF Trade History`, `Claude`.
4. Revoke the Supabase personal access token used for this run; optionally rotate `NEW_DB_PASSWORD` in the dashboard.
5. Delete `.secrets/` (contains user data dumps) once satisfied.
