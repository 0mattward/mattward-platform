# Phase 1 cutover runbook

Commands for PLAYBOOK §8 (C1–C12) and rollback R1, for this repo. Every step marked **[orchestrator only]** touches a
hosted project, a deployment or a production env, and runs only from the orchestrator. Subagents never run them.

Conventions used below:

- `MP` = `/c/Users/mattward/Code/mattward-platform` (main checkout; holds `.secrets/`, the dumps and the secrets file).
- `DG` = `/c/Users/mattward/Code/DailyGameTracker`, `TV` = `/c/Users/mattward/Code/TradeViewer`, `MA` = `/c/Users/mattward/Code/mattward-app`.
- Run the cutover scripts from `MP` (after `p1/cutover-scripts` is merged to `main`). Dumps go to `MP/.secrets/dumps/`.
- The scripts load `MP/.secrets/cutover.env` themselves through dotenv (`CUTOVER_ENV` overrides the path). Shell
  wrappers load it with `set -a; . .secrets/cutover.env; set +a` inside one command, as PLAYBOOK §2 rule 3 says.
- Never echo, print or commit values from the secrets file. Commands below print refs, statuses and counts only.
- Old projects: todaily `cvruvstftjwsanfbxfpd`, TradeViewer auth `ulpinnywqncihutsuvtq`. `import.ts` refuses both as targets.

## Scripts

| Script | Purpose | Network | Writes |
|---|---|---|---|
| `scripts/cutover/export.ts --source todaily\|dynastyff --out <dir> [--local]` | Auth users and identities (both), `public` tables and sequences (todaily) | Management API (read-only) | `<dir>/auth_users.json`, `auth_identities.json`, `tables/*.json`, `sequences.json`, `manifest.json` |
| `scripts/cutover/merge-users.ts --todaily <dir> --dynastyff <dir> --out <dir>` | Merges users by normalised email, requires `OWNER_EMAIL` as the single overlap | none | `users.json`, `identities.json`, `id_map.json`, `summary.json`; on failure `merge-error.json` |
| `scripts/cutover/import.ts (--target <ref> \| --local [--force-local]) --merge <dir> --todaily <dir>` | Loads auth, then todaily in FK order; resets sequences; verifies counts and FKs | Management API or local stack | nothing (exit 1 on any mismatch) |
| `scripts/cutover/make-synthetic.ts [--owner <addr>]` | Synthetic dumps for the rehearsal (no real data) | none | `.secrets/dumps/synthetic-{todaily,dynastyff}/` |

Printed output is counts and names only. Errors pass through a redactor that strips emails and tokens.

---

## C1 Preflight [orchestrator only]

1. All T1 tasks `done` in `docs/STATUS.md`. Secrets complete: every *required* variable in `cutover.env` is non-empty
   (`[ -n "$VAR" ]` per name, print names of missing ones only).
2. Both projects active, refs and statuses only:
   ```bash
   cd /c/Users/mattward/Code/mattward-platform && set -a && . .secrets/cutover.env && set +a
   curl -s -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" https://api.supabase.com/v1/projects \
     | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).map(p=>p.ref+" "+p.status).join("\n")))'
   ```
   Expect both old refs `ACTIVE_HEALTHY`.
3. `vercel whoami`, `fly auth whoami`, `gh auth status`, `docker info` (exit 0).
4. Record the start time in `docs/STATUS.md`.
5. Save the current Vercel production env values for rollback: `vercel env pull .secrets/dumps/todaily.env.production --environment production`
   (the file stays under `.secrets/`).

## C2 Maintenance on [orchestrator only]

todaily (Vercel):
```bash
cd $DG
printf '%s' 1 | vercel env add MAINTENANCE_MODE production
vercel ls todaily --prod            # note the current production deployment URL
vercel redeploy <current-prod-url> --prod
curl -s -o /dev/null -w "%{http_code}\n" https://todaily.mattward.app     # expect 503
```

TradeViewer (Fly):
```bash
fly secrets set MAINTENANCE_MODE=1 -a dynastyff-trade-viewer
curl -s -o /dev/null -w "%{http_code}\n" https://<fly-hostname>/login      # expect 503
```
`<fly-hostname>` is the app's `*.fly.dev` name (`fly status -a dynastyff-trade-viewer`).

## C3 Export [orchestrator only]

```bash
cd /c/Users/mattward/Code/mattward-platform
npx tsx scripts/cutover/export.ts --source todaily   --out .secrets/dumps/todaily
npx tsx scripts/cutover/export.ts --source dynastyff --out .secrets/dumps/dynastyff
```
Each run refuses if `auth` has a user trigger (it would not be replayed). Manifests must be non-empty and match the
live counts. Live counts (counts only):
```bash
curl -s -X POST -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" -H "Content-Type: application/json" \
  https://api.supabase.com/v1/projects/cvruvstftjwsanfbxfpd/database/query --data-binary \
  '{"query":"select (select count(*) from auth.users) as auth_users, (select count(*) from auth.identities) as auth_identities"}'
```
Compare with `.secrets/dumps/todaily/manifest.json` (and the same for `ulpinnywqncihutsuvtq` with `dynastyff`).
A mismatch means the source changed: stop, and re-export after the maintenance window is confirmed.

## C4 Pause TradeViewer's project [orchestrator only]

```bash
curl -s -o /dev/null -w "%{http_code}\n" -X POST -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" \
  https://api.supabase.com/v1/projects/ulpinnywqncihutsuvtq/pause
# poll until paused (status field, never the key values)
curl -s -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" https://api.supabase.com/v1/projects/ulpinnywqncihutsuvtq \
  | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).status))'
```
Repeat the status check until it reports `INACTIVE`. The export from C3 is already on disk.

## C5 Create `mattward-app` [orchestrator only]

```bash
cd /c/Users/mattward/Code/mattward-platform
npx -y supabase@3.4.0 projects create mattward-app --org-id lvekilkeefggypzupjbj --region us-east-2 --db-password "$NEW_DB_PASSWORD"
```
Poll until `ACTIVE_HEALTHY` (`projects list` or the Management API `GET /v1/projects/{ref}`). Append
`NEW_PROJECT_REF`, `NEW_SUPABASE_URL`, `NEW_PUBLISHABLE_KEY`, `NEW_SECRET_KEY` to `.secrets/cutover.env` from
`GET /v1/projects/{ref}/api-keys?reveal=true` with a small node script that writes the file and prints nothing. Record the
ref (not keys) in `docs/STATUS.md` and SPEC §2.

## C6 Schema and config [orchestrator only]

```bash
cd /c/Users/mattward/Code/mattward-platform
npx -y supabase@3.4.0 link --project-ref "$NEW_PROJECT_REF" -p "$NEW_DB_PASSWORD"
npx -y supabase@3.4.0 db push
scripts/configure-auth.sh "$NEW_PROJECT_REF"
npx -y supabase@3.4.0 db diff --linked     # expect: no changes
```
Enable extensions only in Phase 2.

## C7 Import [orchestrator only]

```bash
cd /c/Users/mattward/Code/mattward-platform
npx tsx scripts/cutover/merge-users.ts --todaily .secrets/dumps/todaily --dynastyff .secrets/dumps/dynastyff --out .secrets/dumps/merge
npx tsx scripts/cutover/import.ts --target "$NEW_PROJECT_REF" --merge .secrets/dumps/merge --todaily .secrets/dumps/todaily
```
- `merge-users` must print the merge summary with `overlap 1` and `merged_users` = todaily users + DynastyFF users − 1.
  On failure read `.secrets/dumps/merge/merge-error.json` (contains emails: do not paste it into chat) and stop (R1).
- `import` must print `PASS`. Counts must match the manifests exactly. Otherwise run R1.
- `import` refuses a non-empty target. If a run fails part-way, earlier batches are committed (each batch is its own
  transaction, see `scripts/cutover/lib/sql.ts`). Do not retry into the same project. Record it in `BLOCKED.md` and run R1.
- Sign-in proof (T0.1 method): one imported user signs in with an email code on the new project before C8.

## C8 todaily cutover [orchestrator only]

Production env on the `todaily` Vercel project (values piped from the secrets file, never echoed):
```bash
cd $DG
for v in NEXT_PUBLIC_SUPABASE_URL NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY SUPABASE_SECRET_KEY COOKIE_DOMAIN; do
  vercel env rm "$v" production -y || true
done
printf '%s' "$NEW_SUPABASE_URL"         | vercel env add NEXT_PUBLIC_SUPABASE_URL production
printf '%s' "$NEW_PUBLISHABLE_KEY"      | vercel env add NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY production
printf '%s' "$NEW_SECRET_KEY"           | vercel env add SUPABASE_SECRET_KEY production
printf '%s' ".mattward.app"             | vercel env add COOKIE_DOMAIN production
```
Merge `p1/integration` to `main` in DailyGameTracker and push (this deploys):
```bash
cd $DG && git checkout main && git merge --no-ff p1/integration && git push origin main
vercel ls todaily          # wait for the new deployment to show READY
```
Then remove maintenance and redeploy:
```bash
vercel env rm MAINTENANCE_MODE production -y
vercel redeploy <new-prod-url> --prod
```

## C9 TradeViewer cutover [orchestrator only]

Stage the new values, then unset maintenance. The remap file contains ids only:
```bash
cd /c/Users/mattward/Code/mattward-platform && set -a && . .secrets/cutover.env && set +a
fly secrets set --stage -a dynastyff-trade-viewer \
  SUPABASE_URL="$NEW_SUPABASE_URL" SUPABASE_ANON_KEY="$NEW_PUBLISHABLE_KEY" COOKIE_DOMAIN=.mattward.app \
  USER_ID_REMAP="$(cat .secrets/dumps/merge/id_map.json)"
fly secrets unset --stage MAINTENANCE_MODE -a dynastyff-trade-viewer
```
Merge `p1/integration` to `main` in TradeViewer and push (CI deploys with the staged secrets):
```bash
cd $TV && git checkout main && git merge --no-ff p1/integration && git push origin main
fly logs -a dynastyff-trade-viewer | grep '\[remap\]'     # check the remap counts
fly secrets unset USER_ID_REMAP -a dynastyff-trade-viewer  # the remap is idempotent; unset after the check
```

## C10 Production smoke test [orchestrator only]

1. Create `smoke-<yyyymmdd>@mattward.app` on the new project with the admin API (`email_confirm: true`), using the
   secret key from the secrets file (never echoed):
   ```bash
   curl -s -X POST "$NEW_SUPABASE_URL/auth/v1/admin/users" -H "apikey: $NEW_SECRET_KEY" \
     -H "Authorization: Bearer $NEW_SECRET_KEY" -H "Content-Type: application/json" \
     --data-binary '{"email":"smoke-<yyyymmdd>@mattward.app","email_confirm":true}' -o /dev/null -w "%{http_code}\n"
   ```
2. Get its one-time code without reading an inbox, with `auth.admin.generateLink({ type: "magiclink", email })` and
   read `properties.email_otp`.
3. Playwright in real Chromium against production URLs: sign in on `https://todaily.mattward.app` with the code;
   open `https://dynastyff.mattward.app`, confirm signed in; sign out there; confirm `https://todaily.mattward.app` shows
   signed out. Confirm both return 200 for signed-out pages.
4. Delete the smoke user (authorised for this step only), by its id, through the admin API.
5. Check Vercel and Fly logs for errors for 15 minutes:
   `vercel logs <todaily-prod-url>` and `fly logs -a dynastyff-trade-viewer` (confirm the flags with `vercel --help` first).

## C11 Homepage live [orchestrator only, may run before C1]

```bash
cd $MA
vercel link --project mattward-app --scope 13mjward-3928
vercel git connect
vercel deploy --prod
vercel domains add mattward.app
vercel domains add www.mattward.app
```
`www` redirects to the apex (308). Checks:
```bash
curl -s -o /dev/null -w "%{http_code}\n" https://mattward.app                       # 200
curl -s -o /dev/null -w "%{http_code} %{redirect_url}\n" https://www.mattward.app   # 308 https://mattward.app/
```
Status at the time of writing: already live (STATUS.md).

## C12 Retire the old todaily project [orchestrator only]

After 1 hour without errors:
```bash
curl -s -o /dev/null -w "%{http_code}\n" -X POST -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" \
  https://api.supabase.com/v1/projects/cvruvstftjwsanfbxfpd/pause
```
Then update SPEC §2 (current state), STATUS, and send the one-line "Phase 1 live" notification.

---

## R1 Rollback (any failure in C5–C9) [orchestrator only]

Stop, write what failed in `BLOCKED.md`, then:

1. Restore the TradeViewer auth project (keep the new project; it holds no live writes):
   ```bash
   curl -s -o /dev/null -w "%{http_code}\n" -X POST -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" \
     https://api.supabase.com/v1/projects/ulpinnywqncihutsuvtq/restore
   ```
2. Vercel: put the old values back from `.secrets/dumps/todaily.env.production` (`OLD_TODAILY_*` in the secrets file),
   `vercel env rm` the new values, and `vercel env rm MAINTENANCE_MODE production -y` only after the old values are in place.
   Redeploy with `vercel redeploy <prod-url> --prod`.
3. If the merges were pushed: `git revert -m 1 <merge-commit>` on `main` in DailyGameTracker and TradeViewer, then push.
4. Fly: restore the old values (`SUPABASE_URL=https://ulpinnywqncihutsuvtq.supabase.co`, `SUPABASE_ANON_KEY` from
   `OLD_TV_SUPABASE_ANON_KEY`), `fly secrets unset COOKIE_DOMAIN USER_ID_REMAP -a dynastyff-trade-viewer`, and
   `fly secrets unset MAINTENANCE_MODE -a dynastyff-trade-viewer` once the restored app serves `/login` with 200.
5. Confirm both sites serve normally. Keep the new project for the post-mortem.

---

## Verification queries (counts only)

```bash
# owner present once on the target (replace the value of OWNER_EMAIL from the secrets file in the shell, never in chat)
curl -s -X POST -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" -H "Content-Type: application/json" \
  https://api.supabase.com/v1/projects/$NEW_PROJECT_REF/database/query --data-binary \
  "{\"query\":\"select count(*)::int as n from auth.users where lower(email) = lower('$OWNER_EMAIL')\"}"
```
Expect `1`. The import also checks every foreign key on the target, and `import.ts` exits 1 on any mismatch.

## Local rehearsal (T1.8; may run in a worktree under the stack lock)

Only the local stack is touched. Take `C:\Users\mattward\Code\.stack.lock` first (content: task id) and remove it at the end.
```bash
cd <worktree>
export CUTOVER_ENV=<a fake env file with OWNER_EMAIL=owner@example.test>   # never the real secrets file
export OWNER_EMAIL=owner@example.test
npx tsx scripts/cutover/make-synthetic.ts --owner owner@example.test --out-dir .secrets/dumps
npx tsx scripts/cutover/merge-users.ts --todaily .secrets/dumps/synthetic-todaily --dynastyff .secrets/dumps/synthetic-dynastyff --out .secrets/dumps/merge
npx tsx scripts/cutover/import.ts --local --force-local --merge .secrets/dumps/merge --todaily .secrets/dumps/synthetic-todaily
npx -y supabase@3.4.0 db reset      # restore the seed data
```
`--force-local` truncates the local todaily and auth tables first. It is rejected with `--target`.

## Known limits and assumptions

- Replica mode (`set local session_replication_role = replica`) is verified on the hosted Management API (auth-copy.md,
  2026-11-27). Foreign keys are not checked during load, so `import` checks them afterwards.
- Each batch (up to 1,000 rows or about 1 MB) is one transaction. A failure part-way is not atomic across batches.
- The source tables in the old todaily project are the `public` schema; the new schema is `todaily`. Table names must
  match exactly, and `import` refuses a dump whose tables differ from the target.
- No sequences exist in the todaily schema (all keys are uuid). The sequence reset is a no-op today and stays for safety.
- The DynastyFF export holds auth data only. TradeViewer's app data is in SQLite on Fly and is migrated in Phase 2.
