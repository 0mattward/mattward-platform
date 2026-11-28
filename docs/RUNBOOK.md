# Phase 1 cutover runbook

Commands for PLAYBOOK §8 (C1–C12) and rollback R1, for this repo. Every step marked **[orchestrator only]** touches a
hosted project, a deployment or a production env, and runs only from the orchestrator. Subagents never run them.

Conventions used below:

- The main checkout is `/c/Users/mattward/Code/mattward-platform` (it holds `.secrets/`, the dumps and the secrets file).
  Old and new repos are written out in full: `/c/Users/mattward/Code/DailyGameTracker` (todaily),
  `/c/Users/mattward/Code/TradeViewer` (TradeViewer), `/c/Users/mattward/Code/mattward-app` (homepage).
- Every command that needs a secret is ONE Bash line that starts with
  `set -a; . /c/Users/mattward/Code/mattward-platform/.secrets/cutover.env; set +a;` (PLAYBOOK §2 rule 3). Nothing else
  in this file loads the secrets file. Never echo, print or commit values from it. Commands print refs, statuses
  and counts only.
- Run the cutover scripts from the main checkout (after `p1/cutover-scripts` is merged to `main`). Dumps go to
  `/c/Users/mattward/Code/mattward-platform/.secrets/dumps/`.
- Old projects: todaily `cvruvstftjwsanfbxfpd`, TradeViewer auth `ulpinnywqncihutsuvtq`. `import.ts` refuses both as targets.

## Scripts

| Script | Purpose | Network | Writes |
|---|---|---|---|
| `scripts/cutover/export.ts --source todaily\|dynastyff --out <dir> [--local]` | Auth users and identities (both), `public` tables (todaily). Pages of 1000 rows; numeric columns exported as text | Management API (read-only) | `<dir>/auth_users.json`, `auth_identities.json`, `tables/*.json`, `manifest.json` (written last) |
| `scripts/cutover/merge-users.ts --todaily <dir> --dynastyff <dir> --out <dir>` | Merges users by normalised email, requires `OWNER_EMAIL` as the single overlap; no shared id across sources | none | `users.json`, `identities.json`, `id_map.json`, `summary.json`; on failure `merge-error.json` |
| `scripts/cutover/import.ts (--target <ref> \| --local [--force-local]) --merge <dir> --todaily <dir> [--dry-run]` | Checks everything, then loads auth and todaily in ONE transaction; verifies counts and FKs. `--dry-run` runs every check and prints the request body size, then stops | Management API or local stack (read-only with `--dry-run`) | nothing if a check fails or with `--dry-run`; otherwise the load and nothing else (exit 1 on any mismatch) |
| `scripts/cutover/load-dynastyff.ts --sqlite <copy of app.db> --target local|prod [--dry-run \| --rehearse] [--allow-wal] [--seed <n>] [--allow-any-dump-dir]` | SQLite to dynastyff. Preflight (table and column sets, account-key census, `auth.users` existence, NOT NULL and orphan checks, empty target, conversion errors), then one transaction: load in FK order, reset identity sequences, verify row counts, primary-key digest, 5 seeded samples per table and the jsonb shape; any failure rolls back. `--rehearse` does all of it and then rolls back on purpose. Only prod reads the secrets file (`DYNASTYFF_LOAD_DB_URL`), over TLS; prod takes only a snapshot under `.secrets/` | Postgres (read-only with `--dry-run`) | nothing unless preflight passes; then the load (all or nothing; nothing with `--rehearse`) |
| `scripts/cutover/make-synthetic.ts [--owner <addr>]` | Synthetic dumps for the rehearsal (no real data) | none | `.secrets/dumps/synthetic-{todaily,dynastyff}/` |

Printed output is counts, names and the first line of a database error (with its SQLSTATE). It never prints row data.
The full response of a failed database call goes to `<dump dir>/last-error.txt` under `.secrets/`. Errors pass through
a redactor that strips emails, phone-like numbers and tokens.

---

## C1 Preflight [orchestrator only]

1. All T1 tasks `done` in `docs/STATUS.md`. Secrets complete: every required variable is set. Names only:
   ```bash
   set -a; . /c/Users/mattward/Code/mattward-platform/.secrets/cutover.env; set +a; for v in SUPABASE_ACCESS_TOKEN OWNER_EMAIL OLD_TV_SUPABASE_ANON_KEY; do if [ -n "${!v}" ]; then echo "$v set"; else echo "$v MISSING"; fi; done
   ```
2. Both projects active, refs and statuses only:
   ```bash
   set -a; . /c/Users/mattward/Code/mattward-platform/.secrets/cutover.env; set +a; curl -s -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" https://api.supabase.com/v1/projects | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).map(p=>p.ref+" "+p.status).join("\n")))'
   ```
   Expect both old refs `ACTIVE_HEALTHY`.
3. `vercel whoami`, `fly auth whoami`, `gh auth status`, `docker info` (exit 0).
4. Record the start time in `docs/STATUS.md`.
5. Save the current Vercel production env values for rollback:
   `cd /c/Users/mattward/Code/DailyGameTracker && vercel env pull /c/Users/mattward/Code/mattward-platform/.secrets/dumps/todaily.env.production --environment production`
   (the file stays under `.secrets/`).

## C2 Maintenance on [orchestrator only]

todaily (Vercel):
```bash
cd /c/Users/mattward/Code/DailyGameTracker && printf '%s' 1 | vercel env add MAINTENANCE_MODE production
cd /c/Users/mattward/Code/DailyGameTracker && vercel ls todaily --prod            # note the current production deployment URL
cd /c/Users/mattward/Code/DailyGameTracker && vercel redeploy <current-prod-url> --prod
curl -s -o /dev/null -w "%{http_code}\n" https://todaily.mattward.app     # expect 503
```

TradeViewer (Fly):
```bash
fly secrets set MAINTENANCE_MODE=1 -a dynastyff-trade-viewer
curl -s -o /dev/null -w "%{http_code}\n" https://<fly-hostname>/login      # expect 503
```
`<fly-hostname>` is the app's `*.fly.dev` name (`fly status -a dynastyff-trade-viewer`).

## C3 Export [orchestrator only]

Each run prints a table per source: exported rows, live count (`count(*)` after the export) and `status`. A
MISMATCH means the source changed during the export: the run fails and writes no manifest. Stop, and re-export after
the maintenance window is confirmed.
```bash
set -a; . /c/Users/mattward/Code/mattward-platform/.secrets/cutover.env; set +a; cd /c/Users/mattward/Code/mattward-platform && npx tsx scripts/cutover/export.ts --source todaily --out .secrets/dumps/todaily
set -a; . /c/Users/mattward/Code/mattward-platform/.secrets/cutover.env; set +a; cd /c/Users/mattward/Code/mattward-platform && npx tsx scripts/cutover/export.ts --source dynastyff --out .secrets/dumps/dynastyff
```
Each run refuses if `auth` has a user trigger (it would not be replayed). Compare the printed counts with the
manifests (`/c/Users/mattward/Code/mattward-platform/.secrets/dumps/<name>/manifest.json`).

## C4 Pause TradeViewer's project [orchestrator only]

```bash
set -a; . /c/Users/mattward/Code/mattward-platform/.secrets/cutover.env; set +a; curl -s -o /dev/null -w "%{http_code}\n" -X POST -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" https://api.supabase.com/v1/projects/ulpinnywqncihutsuvtq/pause
set -a; . /c/Users/mattward/Code/mattward-platform/.secrets/cutover.env; set +a; curl -s -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" https://api.supabase.com/v1/projects/ulpinnywqncihutsuvtq | node -pe 'JSON.parse(require("fs").readFileSync(0,"utf8")).status'
```
Repeat the status check until it reports `INACTIVE`. The export from C3 is already on disk.

## C5 Create `mattward-app` [orchestrator only]

Dumps and the secrets file must sit under a `.secrets` folder. The scripts refuse any other `--out`, `--todaily` or
`--merge` path (the only override is `--local --allow-any-dump-dir`, for tests).

Generate the database password once and append it to the secrets file (the value is never printed):
```bash
node -e 'const c=require("crypto"),fs=require("fs");const f="C:/Users/mattward/Code/mattward-platform/.secrets/cutover.env";if(!/^NEW_DB_PASSWORD=/m.test(fs.readFileSync(f,"utf8")))fs.appendFileSync(f,"\nNEW_DB_PASSWORD=\""+c.randomBytes(24).toString("hex")+"\"\n")'
```
Create the project (cost must be $0):
```bash
set -a; . /c/Users/mattward/Code/mattward-platform/.secrets/cutover.env; set +a; cd /c/Users/mattward/Code/mattward-platform && npx -y supabase@3.4.0 projects create mattward-app --org-id lvekilkeefggypzupjbj --region us-east-2 --db-password "$NEW_DB_PASSWORD"
```
Poll until `ACTIVE_HEALTHY` (`GET /v1/projects/{ref}`, status only). Record the ref in `docs/STATUS.md` and SPEC §2 (the
ref itself, not keys). Add the `NEW_PROJECT_REF` line first, with the ref that `projects create` printed (a ref is not a
secret): `echo 'NEW_PROJECT_REF=<ref>' >> /c/Users/mattward/Code/mattward-platform/.secrets/cutover.env`. Then write
`NEW_SUPABASE_URL`, `NEW_PUBLISHABLE_KEY` and `NEW_SECRET_KEY` into the secrets file from `GET /v1/projects/{ref}/api-keys?reveal=true`.
The node one-liner replaces any earlier lines with those names, and prints only the names it wrote:
```bash
set -a; . /c/Users/mattward/Code/mattward-platform/.secrets/cutover.env; set +a; node -e 'const fs=require("fs");const f="C:/Users/mattward/Code/mattward-platform/.secrets/cutover.env";const ref=process.env.NEW_PROJECT_REF;const names=["NEW_SUPABASE_URL","NEW_PUBLISHABLE_KEY","NEW_SECRET_KEY"];fetch("https://api.supabase.com/v1/projects/"+ref+"/api-keys?reveal=true",{headers:{Authorization:"Bearer "+process.env.SUPABASE_ACCESS_TOKEN}}).then(r=>{if(!r.ok)throw new Error("HTTP "+r.status);return r.json()}).then(keys=>{const pub=keys.find(k=>k.type==="publishable")||keys.find(k=>k.name==="anon");const sec=keys.find(k=>k.type==="secret")||keys.find(k=>k.name==="service_role");if(!pub||!sec)throw new Error("publishable or secret key not in the response");const kept=fs.readFileSync(f,"utf8").split(/\r?\n/).filter(l=>l.trim()!==""&&!names.some(n=>l.startsWith(n+"=")));kept.push("NEW_SUPABASE_URL=\"https://"+ref+".supabase.co\"","NEW_PUBLISHABLE_KEY=\""+pub.api_key+"\"","NEW_SECRET_KEY=\""+sec.api_key+"\"");fs.writeFileSync(f,kept.join("\n")+"\n");console.log("written: NEW_SUPABASE_URL, NEW_PUBLISHABLE_KEY, NEW_SECRET_KEY")}).catch(e=>{console.error("error: "+e.message);process.exit(1)})'
```

## C6 Schema and config [orchestrator only]

```bash
set -a; . /c/Users/mattward/Code/mattward-platform/.secrets/cutover.env; set +a; cd /c/Users/mattward/Code/mattward-platform && npx -y supabase@3.4.0 link --project-ref "$NEW_PROJECT_REF" -p "$NEW_DB_PASSWORD"
set -a; . /c/Users/mattward/Code/mattward-platform/.secrets/cutover.env; set +a; cd /c/Users/mattward/Code/mattward-platform && npx -y supabase@3.4.0 db push
set -a; . /c/Users/mattward/Code/mattward-platform/.secrets/cutover.env; set +a; cd /c/Users/mattward/Code/mattward-platform && CUTOVER_ENV=/c/Users/mattward/Code/mattward-platform/.secrets/cutover.env scripts/configure-auth.sh "$NEW_PROJECT_REF"
set -a; . /c/Users/mattward/Code/mattward-platform/.secrets/cutover.env; set +a; cd /c/Users/mattward/Code/mattward-platform && npx -y supabase@3.4.0 db diff --linked     # expect: no changes
```
`configure-auth.sh` takes `CUTOVER_ENV` explicitly, so its default never depends on where it is run. Enable extensions
only in Phase 2.

### C6b Body-size probe [orchestrator only]

Read-only. It checks that the Management API accepts a request body as large as the import's. Run it after C6, with
the dumps from C3 (the merge is the same one C7 runs; it only reads the dumps):
```bash
set -a; . /c/Users/mattward/Code/mattward-platform/.secrets/cutover.env; set +a; cd /c/Users/mattward/Code/mattward-platform && npx tsx scripts/cutover/merge-users.ts --todaily .secrets/dumps/todaily --dynastyff .secrets/dumps/dynastyff --out .secrets/dumps/merge
set -a; . /c/Users/mattward/Code/mattward-platform/.secrets/cutover.env; set +a; cd /c/Users/mattward/Code/mattward-platform && npx tsx scripts/cutover/import.ts --target "$NEW_PROJECT_REF" --merge .secrets/dumps/merge --todaily .secrets/dumps/todaily --dry-run
```
The dry run prints `dry run: request body N bytes`. Use that N in the probe (replace `<N>`); the probe sends a filler of N
bytes, so its request is a little larger than the real load. It expects `HTTP 200` and prints nothing else:
```bash
set -a; . /c/Users/mattward/Code/mattward-platform/.secrets/cutover.env; set +a; cd /c/Users/mattward/Code/mattward-platform && N=<N> node -e 'const n=Number(process.env.N);fetch("https://api.supabase.com/v1/projects/"+process.env.NEW_PROJECT_REF+"/database/query",{method:"POST",headers:{Authorization:"Bearer "+process.env.SUPABASE_ACCESS_TOKEN,"Content-Type":"application/json"},body:JSON.stringify({query:"select length($p$"+"x".repeat(n)+"$p$) as n"})}).then(r=>console.log("HTTP "+r.status)).catch(()=>{console.log("request failed");process.exit(1)})'
```
Anything other than `HTTP 200` stops the cutover before C7. The dry run exits before writing, so the target stays empty.

## C7 Import [orchestrator only]

```bash
set -a; . /c/Users/mattward/Code/mattward-platform/.secrets/cutover.env; set +a; cd /c/Users/mattward/Code/mattward-platform && npx tsx scripts/cutover/merge-users.ts --todaily .secrets/dumps/todaily --dynastyff .secrets/dumps/dynastyff --out .secrets/dumps/merge
set -a; . /c/Users/mattward/Code/mattward-platform/.secrets/cutover.env; set +a; cd /c/Users/mattward/Code/mattward-platform && npx tsx scripts/cutover/import.ts --target "$NEW_PROJECT_REF" --merge .secrets/dumps/merge --todaily .secrets/dumps/todaily
```
- `merge-users` must print the merge summary with `overlap 1` and `merged_users` = todaily users + DynastyFF users − 1.
  On failure read `/c/Users/mattward/Code/mattward-platform/.secrets/dumps/merge/merge-error.json` (contains emails: do
  not paste it into chat) and stop (R1).
- `import` first checks everything and writes nothing if a check fails: table sets, the schema (a column the target
  lacks, or a NOT NULL column without a default that the source lacks), serial or identity columns in todaily, and an
  empty target. The failure message names columns only.
- `import` loads auth and todaily in ONE request, one transaction. Above `MAX_SINGLE_TX_BYTES` (default 8 MB, counted
  on the request body the API receives) it refuses before writing anything. The real data is small, so a refusal
  means something unexpected is in the dump: stop.
- `import` must print `PASS`. Counts must match the manifests exactly. On `MISMATCH` after a successful load (the data
  is committed), run R1.
- Atomicity: after an error, the simple-query protocol skips the rest of the script, so `COMMIT` never runs and the
  load rolls back. A timeout or a dropped connection is ambiguous: the commit may or may not have happened.
- **On any import error** (not a `MISMATCH`), first run this read-only count (names and counts only):
  ```bash
  set -a; . /c/Users/mattward/Code/mattward-platform/.secrets/cutover.env; set +a; curl -s -X POST -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" -H "Content-Type: application/json" https://api.supabase.com/v1/projects/$NEW_PROJECT_REF/database/query --data-binary "{\"query\":\"select table_schema||'.'||table_name as t, (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text as n from information_schema.tables where (table_schema = 'todaily' or (table_schema = 'auth' and table_name in ('users', 'identities'))) and table_type = 'BASE TABLE' order by 1\"}"
  ```
  Every count `0`: nothing was committed, so the same import can be rerun. Any count above `0`: stop and run R1.
- A database error prints its SQLSTATE and first line only, with quoted values blanked to `"[value]"`. The full response
  is in `/c/Users/mattward/Code/mattward-platform/.secrets/dumps/todaily/last-error.txt`. Do not paste it into chat.
- Sign-in proof is the C10 smoke user (admin `generateLink`), run after C9 as part of C10.

## C8 todaily cutover [orchestrator only]

Production env on the `todaily` Vercel project (values piped from the secrets file, never echoed):
```bash
cd /c/Users/mattward/Code/DailyGameTracker && for v in NEXT_PUBLIC_SUPABASE_URL NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY SUPABASE_SECRET_KEY COOKIE_DOMAIN; do vercel env rm "$v" production -y || true; done
set -a; . /c/Users/mattward/Code/mattward-platform/.secrets/cutover.env; set +a; cd /c/Users/mattward/Code/DailyGameTracker && printf '%s' "$NEW_SUPABASE_URL" | vercel env add NEXT_PUBLIC_SUPABASE_URL production
set -a; . /c/Users/mattward/Code/mattward-platform/.secrets/cutover.env; set +a; cd /c/Users/mattward/Code/DailyGameTracker && printf '%s' "$NEW_PUBLISHABLE_KEY" | vercel env add NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY production
set -a; . /c/Users/mattward/Code/mattward-platform/.secrets/cutover.env; set +a; cd /c/Users/mattward/Code/DailyGameTracker && printf '%s' "$NEW_SECRET_KEY" | vercel env add SUPABASE_SECRET_KEY production
set -a; . /c/Users/mattward/Code/mattward-platform/.secrets/cutover.env; set +a; cd /c/Users/mattward/Code/DailyGameTracker && printf '%s' ".mattward.app" | vercel env add COOKIE_DOMAIN production
```
Merge `p1/integration` to `main` in DailyGameTracker and push (this deploys):
```bash
cd /c/Users/mattward/Code/DailyGameTracker && git checkout main && git merge --no-ff p1/integration && git push origin main
cd /c/Users/mattward/Code/DailyGameTracker && vercel ls todaily          # wait for the new deployment to show READY
```
Then remove maintenance and redeploy:
```bash
cd /c/Users/mattward/Code/DailyGameTracker && vercel env rm MAINTENANCE_MODE production -y
cd /c/Users/mattward/Code/DailyGameTracker && vercel redeploy <new-prod-url> --prod
```

## C9 TradeViewer cutover [orchestrator only]

Stage the new values, then unset maintenance. The remap file contains ids only:
```bash
set -a; . /c/Users/mattward/Code/mattward-platform/.secrets/cutover.env; set +a; cd /c/Users/mattward/Code/mattward-platform && fly secrets set --stage -a dynastyff-trade-viewer SUPABASE_URL="$NEW_SUPABASE_URL" SUPABASE_ANON_KEY="$NEW_PUBLISHABLE_KEY" COOKIE_DOMAIN=.mattward.app USER_ID_REMAP="$(cat .secrets/dumps/merge/id_map.json)"
fly secrets unset --stage MAINTENANCE_MODE -a dynastyff-trade-viewer
```
Merge `p1/integration` to `main` in TradeViewer and push (CI deploys with the staged secrets):
```bash
cd /c/Users/mattward/Code/TradeViewer && git checkout main && git merge --no-ff p1/integration && git push origin main
fly logs -a dynastyff-trade-viewer | grep '\[remap\]'     # check the remap counts
fly secrets unset USER_ID_REMAP -a dynastyff-trade-viewer  # the remap is idempotent; unset after the check
```

## C10 Production smoke test [orchestrator only]

1. Create `smoke-<yyyymmdd>@mattward.app` on the new project with the admin API (`email_confirm: true`):
   ```bash
   set -a; . /c/Users/mattward/Code/mattward-platform/.secrets/cutover.env; set +a; curl -s -X POST "$NEW_SUPABASE_URL/auth/v1/admin/users" -H "apikey: $NEW_SECRET_KEY" -H "Authorization: Bearer $NEW_SECRET_KEY" -H "Content-Type: application/json" --data-binary '{"email":"smoke-<yyyymmdd>@mattward.app","email_confirm":true}' -o /dev/null -w "%{http_code}\n"
   ```
2. Get its one-time code without reading an inbox, with `auth.admin.generateLink({ type: "magiclink", email })` and
   read `properties.email_otp`. Keep the value in the browser step only; never print it.
3. Playwright in real Chromium against production URLs: sign in on `https://todaily.mattward.app` with the code;
   open `https://dynastyff.mattward.app`, confirm signed in; sign out there; confirm `https://todaily.mattward.app` shows
   signed out. Confirm both return 200 for signed-out pages.
4. Delete the smoke user (authorised for this step only), by its id, through the admin API.
5. Check Vercel and Fly logs for errors for 15 minutes:
   `cd /c/Users/mattward/Code/DailyGameTracker && vercel logs <todaily-prod-url>` and `fly logs -a dynastyff-trade-viewer`
   (confirm the flags with `vercel --help` first).

## C11 Homepage live [orchestrator only, may run before C1]

```bash
cd /c/Users/mattward/Code/mattward-app && vercel link --project mattward-app --scope 13mjward-3928
cd /c/Users/mattward/Code/mattward-app && vercel git connect
cd /c/Users/mattward/Code/mattward-app && vercel deploy --prod
cd /c/Users/mattward/Code/mattward-app && vercel domains add mattward.app
cd /c/Users/mattward/Code/mattward-app && vercel domains add www.mattward.app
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
set -a; . /c/Users/mattward/Code/mattward-platform/.secrets/cutover.env; set +a; curl -s -o /dev/null -w "%{http_code}\n" -X POST -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" https://api.supabase.com/v1/projects/cvruvstftjwsanfbxfpd/pause
```
Then update SPEC §2 (current state), STATUS, and send the one-line "Phase 1 live" notification.

---

## D5-D6 SQLite snapshot and load [orchestrator only]

Run after D4 (maintenance on, no sync running). Run from the main checkout so the secrets file resolves. The load
loads only a snapshot under `.secrets/`, and the prod run reads `DYNASTYFF_LOAD_DB_URL` (session pooler or direct,
role `postgres`) from the secrets file; the orchestrator writes it there, never into the command line.

D5 snapshot: a consistent single file, made ON THE MACHINE with SQLite's online backup API (not a raw copy of app.db, whose
-wal may hold committed pages). Nothing here touches the live app.db; the only file we create on the machine is the
temp copy `/app/data/snap.db`, which step 6 removes.

1. Write the on-machine script and the local verifier under the main checkout's `.secrets/dumps` (it is not a secret,
   but it is kept with the dumps):
```bash
cd /c/Users/mattward/Code/mattward-platform && mkdir -p .secrets/dumps && cat > .secrets/dumps/snap.cjs <<'EOF'
// Runs on the Fly machine: node /tmp/snap.cjs check|snapshot|remove. Prints flags and table counts only.
const fs = require('fs');
const { createRequire } = require('module');
const D = createRequire('/app/package.json')('better-sqlite3');
const SRC = '/app/data/app.db';
const SNAP = '/app/data/snap.db';
const open = (file) => new D(file, { readonly: true, fileMustExist: true });
const running = (db) => db.prepare("select count(*) as n from sync_runs where status = 'running'").get().n;
const counts = (db) => {
  const out = {};
  const names = db.prepare("select name from sqlite_master where type = 'table' and name not like 'sqlite_%' order by name").all();
  for (const { name } of names) out[name] = db.prepare('select count(*) as n from "' + name.replace(/"/g, '""') + '"').get().n;
  return out;
};
(async () => {
  const cmd = process.argv[2];
  if (cmd === 'check') {
    const db = open(SRC);
    const n = running(db);
    db.close();
    const walBytes = fs.existsSync(SRC + '-wal') ? fs.statSync(SRC + '-wal').size : 0;
    console.log(JSON.stringify({ runningSyncs: n, walBytes }));
  } else if (cmd === 'snapshot') {
    if (fs.existsSync(SNAP)) throw new Error('snap.db already exists; run remove first');
    const src = open(SRC);
    const n = running(src);
    if (n !== 0) { src.close(); throw new Error('a sync is running (' + n + '); refusing to snapshot'); }
    await src.backup(SNAP);
    src.close();
    const snap = open(SNAP);
    console.log(JSON.stringify({ quickCheck: snap.prepare('pragma quick_check').all().map((r) => Object.values(r)[0]), counts: counts(snap) }));
    snap.close();
  } else if (cmd === 'remove') {
    for (const f of [SNAP, SNAP + '-wal', SNAP + '-shm']) if (fs.existsSync(f)) fs.unlinkSync(f);
    console.log('removed snap.db');
  } else {
    throw new Error('usage: node /tmp/snap.cjs check|snapshot|remove');
  }
})().catch((e) => { console.error('error: ' + e.message); process.exit(1); });
EOF
cat > .secrets/dumps/verify-snap.cjs <<'EOF'
// Local check of a downloaded snapshot: node verify-snap.cjs <file>. Prints the quick_check result and table counts.
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(process.argv[2], { readOnly: true });
const out = {};
for (const { name } of db.prepare("select name from sqlite_master where type = 'table' and name not like 'sqlite_%' order by name").all()) {
  out[name] = db.prepare('select count(*) as n from "' + name.replace(/"/g, '""') + '"').get().n;
}
console.log(JSON.stringify({ quickCheck: db.prepare('pragma quick_check').all().map((r) => Object.values(r)[0]), counts: out }));
db.close();
EOF
```
2. Upload the script and check (read-only apart from the upload to /tmp). Expect `runningSyncs` `0`; the snapshot step refuses otherwise:
```bash
cd /c/Users/mattward/Code/mattward-platform && fly ssh sftp put .secrets/dumps/snap.cjs /tmp/snap.cjs -a dynastyff-trade-viewer
cd /c/Users/mattward/Code/mattward-platform && fly ssh console -a dynastyff-trade-viewer -C "node /tmp/snap.cjs check"
```
3. Take the snapshot on the machine. It prints `quickCheck` and the table counts (note them):
```bash
cd /c/Users/mattward/Code/mattward-platform && fly ssh console -a dynastyff-trade-viewer -C "node /tmp/snap.cjs snapshot"
```
4. Download it and verify locally. `quickCheck` must be `["ok"]` and `counts` must equal step 3's counts exactly:
```bash
cd /c/Users/mattward/Code/mattward-platform && fly ssh sftp get /app/data/snap.db .secrets/dumps/app-<timestamp>.db -a dynastyff-trade-viewer
cd /c/Users/mattward/Code/mattward-platform && node .secrets/dumps/verify-snap.cjs .secrets/dumps/app-<timestamp>.db
```
5. Remove the temp snapshot and the uploaded script from the machine (our files, not user data):
```bash
cd /c/Users/mattward/Code/mattward-platform && fly ssh console -a dynastyff-trade-viewer -C "node /tmp/snap.cjs remove && rm -f /tmp/snap.cjs"
```

Rehearsal against prod (optional, before D6; the dynastyff tables are empty, so the whole load and its verification run
and then ROLLBACK, leaving nothing behind; it reads the snapshot and writes nothing that survives):
```bash
set -a; . /c/Users/mattward/Code/mattward-platform/.secrets/cutover.env; set +a; cd /c/Users/mattward/Code/mattward-platform && npx tsx scripts/cutover/load-dynastyff.ts --sqlite .secrets/dumps/app-<timestamp>.db --target prod --rehearse
```
Dry run (preflight only, writes nothing):
```bash
set -a; . /c/Users/mattward/Code/mattward-platform/.secrets/cutover.env; set +a; cd /c/Users/mattward/Code/mattward-platform && npx tsx scripts/cutover/load-dynastyff.ts --sqlite .secrets/dumps/app-<timestamp>.db --target prod --dry-run
```
D6 load (one transaction; the verification runs inside it and any mismatch rolls everything back; exit 0 only when every table is PASS and committed):
```bash
set -a; . /c/Users/mattward/Code/mattward-platform/.secrets/cutover.env; set +a; cd /c/Users/mattward/Code/mattward-platform && npx tsx scripts/cutover/load-dynastyff.ts --sqlite .secrets/dumps/app-<timestamp>.db --target prod
```
Prod TLS: `--target prod` connects with `ssl: 'require'` and refuses a `DYNASTYFF_LOAD_DB_URL` that sets `sslmode=disable`. Prod takes only a snapshot under `.secrets/`, and a SQLite file with a non-empty sibling `-wal` is refused unless `--allow-wal` (the snapshot above has none). Prod errors are labelled "production database error".

If the load fails, Fly is still the live system: turn maintenance off (`fly secrets unset MAINTENANCE_MODE -a dynastyff-trade-viewer`) and record the failure. A preflight refusal means nothing was written.

Load checks, in order (all inside the one transaction unless noted): preflight (before any write): table and column sets, account-key census, NOT NULL and orphan checks per foreign key on the rows to load, empty target, and conversion errors (invalid JSON, a NUL character in text or JSON). Load: FK order, batches of 1,000, identity sequences reset. Verify: row counts, md5 of the ordered primary keys (tables up to 200k rows), 5 seeded samples per table, and the jsonb check (every `raw_json` must be a JSON object, counted against the source). Session timeouts inside the transaction: lock 5 s, statement 300 s, idle 60 s.

Local rehearsal against a copy (T2.5 acceptance; take the stack lock first, the local target must be empty, and the
verification output is the record). The placeholder `auth.users` rows for the copy's account ids must exist first, and
are removed afterwards (see docs/research/auth-copy.md):
```bash
cd /c/Users/mattward/Code/mattward-platform-wt/p2-loader && npx tsx scripts/cutover/load-dynastyff.ts --sqlite C:/Users/mattward/Code/.tv-sqlite-copy/app.db --target local --dry-run --allow-any-dump-dir
cd /c/Users/mattward/Code/mattward-platform-wt/p2-loader && npx tsx scripts/cutover/load-dynastyff.ts --sqlite C:/Users/mattward/Code/.tv-sqlite-copy/app.db --target local --rehearse --allow-any-dump-dir
cd /c/Users/mattward/Code/mattward-platform-wt/p2-loader && npx tsx scripts/cutover/load-dynastyff.ts --sqlite C:/Users/mattward/Code/.tv-sqlite-copy/app.db --target local --allow-any-dump-dir
```
`--rehearse` runs the whole load and verification and then rolls back (it must print PASS and leave 0 rows). Then the real
local load, then empty the local dynastyff tables again (`delete from dynastyff.transactions` and the other tables the
load filled) and release the stack lock.

Local errors with `--allow-any-dump-dir` go to `<worktree>/.secrets/dumps/local-rehearsal/last-error.txt`.

Integration test of the loader (local stack only, DB-free by default; `npm run cutover:test` skips it). It loads a
three-row SQLite file with `--rehearse` and then for real, asserts `jsonb_typeof(raw_json) = 'object'`, and deletes its
rows afterwards. Take the stack lock first and run it from the worktree:
```bash
cd /c/Users/mattward/Code/mattward-platform-wt/p2-loader && DYNASTYFF_LOADER_IT=1 npx vitest run scripts/cutover/load-dynastyff.integration.test.ts
```

---

## R1 Rollback (any failure in C5–C9) [orchestrator only]

Stop, write what failed in `BLOCKED.md`, then:

1. Pause the new project first. The free plan allows only two active projects, and the old todaily project is still
   active, so the restore in step 2 would fail while the new project runs. Poll until it reports `INACTIVE`:
   ```bash
   set -a; . /c/Users/mattward/Code/mattward-platform/.secrets/cutover.env; set +a; curl -s -o /dev/null -w "%{http_code}\n" -X POST -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" https://api.supabase.com/v1/projects/$NEW_PROJECT_REF/pause
   set -a; . /c/Users/mattward/Code/mattward-platform/.secrets/cutover.env; set +a; for i in $(seq 1 30); do s=$(curl -s -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" https://api.supabase.com/v1/projects/$NEW_PROJECT_REF | node -pe 'JSON.parse(require("fs").readFileSync(0,"utf8")).status'); echo "$s"; [ "$s" = INACTIVE ] && break; sleep 10; done
   ```
   Do not go on to step 2 until the last status is `INACTIVE`.
2. Restore the TradeViewer auth project (the new project holds no live writes):
   ```bash
   set -a; . /c/Users/mattward/Code/mattward-platform/.secrets/cutover.env; set +a; curl -s -o /dev/null -w "%{http_code}\n" -X POST -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" https://api.supabase.com/v1/projects/ulpinnywqncihutsuvtq/restore
   ```
3. Vercel: put the old values back from `/c/Users/mattward/Code/mattward-platform/.secrets/dumps/todaily.env.production`.
   Per variable, the old value is read inside the same shell and never printed: remove the new value, then add the old
   one back (a variable with no old value is only removed). Then remove maintenance, but only after the old values are
   in place:
   ```bash
   set -a; . /c/Users/mattward/Code/mattward-platform/.secrets/cutover.env; set +a; cd /c/Users/mattward/Code/DailyGameTracker && for v in NEXT_PUBLIC_SUPABASE_URL NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY SUPABASE_SECRET_KEY COOKIE_DOMAIN; do VALUE=$(grep -m1 "^$v=" /c/Users/mattward/Code/mattward-platform/.secrets/dumps/todaily.env.production | cut -d= -f2- | sed 's/^"//;s/"$//'); vercel env rm "$v" production --yes; if [ -n "$VALUE" ]; then printf '%s' "$VALUE" | vercel env add "$v" production; fi; done
   ```
   Then `vercel env rm MAINTENANCE_MODE production --yes` and redeploy with `vercel redeploy <prod-url> --prod`.
4. If the merges were pushed: `git revert -m 1 <merge-commit>` on `main` in DailyGameTracker and TradeViewer, then push.
5. Fly: restore the old values from the secrets file (the values never appear in the command text or the output):
   ```bash
   set -a; . /c/Users/mattward/Code/mattward-platform/.secrets/cutover.env; set +a; cd /c/Users/mattward/Code/mattward-platform && fly secrets set SUPABASE_URL="https://ulpinnywqncihutsuvtq.supabase.co" SUPABASE_ANON_KEY="$OLD_TV_SUPABASE_ANON_KEY" -a dynastyff-trade-viewer
   ```
   Then `fly secrets unset COOKIE_DOMAIN USER_ID_REMAP -a dynastyff-trade-viewer`, and `fly secrets unset MAINTENANCE_MODE -a dynastyff-trade-viewer`
   once the restored app serves `/login` with 200.
6. Confirm both sites serve normally. Keep the new project (paused) for the post-mortem.

---

## Verification queries (counts only)

```bash
# owner present once on the target (the owner address is read from the secrets file inside the command, never printed)
set -a; . /c/Users/mattward/Code/mattward-platform/.secrets/cutover.env; set +a; curl -s -X POST -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" -H "Content-Type: application/json" https://api.supabase.com/v1/projects/$NEW_PROJECT_REF/database/query --data-binary "{\"query\":\"select count(*)::int as n from auth.users where lower(email) = lower('$OWNER_EMAIL')\"}"
```
Expect `1`. The import also checks every foreign key on the target, and `import.ts` exits 1 on any mismatch.

## Local rehearsal (T1.8; may run in a worktree under the stack lock)

Only the local stack is touched. Take `C:\Users\mattward\Code\.stack.lock` first (content: task id) and remove it at the end.
Use a fake secrets file (it holds `OWNER_EMAIL=owner@example.test` and nothing else). Outside the main checkout,
`CUTOVER_ENV` must be set: the default secrets file is refused by `merge-users` and `--local` runs.
```bash
cd <worktree>
export CUTOVER_ENV=<worktree>/.secrets/rehearsal.env
export OWNER_EMAIL=owner@example.test
npx tsx scripts/cutover/make-synthetic.ts --owner owner@example.test --out-dir .secrets/dumps
npx tsx scripts/cutover/merge-users.ts --todaily .secrets/dumps/synthetic-todaily --dynastyff .secrets/dumps/synthetic-dynastyff --out .secrets/dumps/merge
npx tsx scripts/cutover/import.ts --local --dry-run --merge .secrets/dumps/merge --todaily .secrets/dumps/synthetic-todaily
npx tsx scripts/cutover/import.ts --local --force-local --merge .secrets/dumps/merge --todaily .secrets/dumps/synthetic-todaily
npx -y supabase@3.4.0 db reset      # restore the seed data
```
`--force-local` truncates the local todaily and auth tables first, in the same transaction as the load. It is rejected
with `--target`. The `--dry-run` line prints the request body size N. The Management API probe of C6b needs the hosted
API, so the rehearsal runs the same probe through the local connection (read-only; nothing is sent to a hosted project):
```bash
N=<N> npx tsx -e 'import("./scripts/cutover/lib/local.ts").then(async (m)=>{const n=Number(process.env.N);const rows=await m.localQuery("select length($p$"+"x".repeat(n)+"$p$) as n");console.log("local probe: length "+rows[0].n);await m.closeLocal()}).catch(()=>{console.log("local probe failed");process.exit(1)})'
```
The rehearsal's `.secrets/dumps` is under a `.secrets` folder, so it needs no override. The `--allow-any-dump-dir`
flag exists for tests only and is refused without `--local`.

## Known limits and assumptions

- The load is ONE transaction with replica mode (`set local session_replication_role = replica`), verified on the
  hosted Management API (auth-copy.md, 2026-11-27). Foreign keys are not checked during the load, so `import` checks
  them afterwards.
- A load error rolls back the single transaction, but a timeout or dropped connection is ambiguous. C7 says how to
  decide: count the target first, then rerun only when every count is 0. A `MAX_SINGLE_TX_BYTES` refusal (default 8 MB,
  on the request body) also writes nothing. A verification mismatch after a successful commit leaves data in place:
  that is R1, not a retry.
- The source tables in the old todaily project are the `public` schema; the new schema is `todaily`. Table names must
  match exactly, and `import` refuses a dump whose tables differ from the target.
- No sequences are exported or reset: all todaily keys are uuid. `import` refuses a target with any serial or identity
  column, because the load does not reset sequences.
- Numeric columns travel as text in the dump and Postgres casts them back on import, so no digit is lost.
- The DynastyFF export holds auth data only. TradeViewer's app data is in SQLite on Fly and is migrated in Phase 2.
