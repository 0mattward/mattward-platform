// Integration test for scripts/cutover/load-dynastyff.ts against the LOCAL stack only. Skipped unless the environment
// has DYNASTYFF_LOADER_IT=1, so `npm run cutover:test` stays DB-free.
//
// Run it (local stack only, never a hosted project):
//   1. Start the local stack (`npx -y supabase@3.4.0 start`) and take the stack lock (C:\Users\mattward\Code\.stack.lock,
//      content: your task id; remove it afterwards). dynastyff.transactions must be empty.
//   2. From the repo root: DYNASTYFF_LOADER_IT=1 npx vitest run scripts/cutover/load-dynastyff.integration.test.ts
// The test loads a three-row SQLite file (one table) with --rehearse, then for real, asserts that raw_json is stored as
// jsonb objects, and deletes its rows from dynastyff.transactions afterwards.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { localDbUrl } from "./lib/local";

const enabled = process.env.DYNASTYFF_LOADER_IT === "1";
const LOADER = path.resolve("scripts/cutover/load-dynastyff.ts");

describe.skipIf(!enabled)("load-dynastyff against the local stack", () => {
  let dir = "";
  let sqlitePath = "";
  let url = "";
  let sql: postgres.Sql;

  const count = async (): Promise<number> => {
    const rows = await sql`select count(*)::int as n from dynastyff.transactions`;
    return Number(rows[0]?.n ?? 0);
  };

  const runLoader = (extra: string[]) =>
    spawnSync(
      "npx",
      ["tsx", LOADER, "--sqlite", sqlitePath, "--target", "local", "--allow-any-dump-dir", ...extra],
      { encoding: "utf8", shell: true, env: { ...process.env, LOCAL_DB_URL: url } },
    );

  beforeAll(async () => {
    url = localDbUrl();
    sql = postgres(url, { max: 1, prepare: false, onnotice: () => undefined });
    if ((await count()) !== 0) throw new Error("dynastyff.transactions is not empty on the local stack; refusing to run");

    dir = mkdtempSync(path.join(os.tmpdir(), "dynastyff-it-"));
    sqlitePath = path.join(dir, "tiny.db");
    const db = new DatabaseSync(sqlitePath);
    db.exec(`create table transactions (
      transaction_id text primary key, root_league_id text not null, league_id text not null,
      season integer not null, week integer not null, type text not null, created_at bigint not null,
      raw_json text not null)`);
    const insert = db.prepare(
      "insert into transactions (transaction_id, root_league_id, league_id, season, week, type, created_at, raw_json) values (?, ?, ?, ?, ?, ?, ?, ?)",
    );
    insert.run("tx-1", "root-1", "league-1", 2026, 1, "trade", 1700000000000, '{ "k" : 1, "items": [1, 2] }');
    insert.run("tx-2", "root-1", "league-1", 2026, 2, "waiver", 1700000100000, '{"k":2}');
    db.close();
  });

  afterAll(async () => {
    if (sql) {
      await sql`delete from dynastyff.transactions`;
      await sql.end({ timeout: 5 });
    }
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it("rehearsal passes and leaves nothing behind", async () => {
    const r = runLoader(["--rehearse"]);
    expect(r.status, `${r.stdout}\n${r.stderr}`).toBe(0);
    expect(await count()).toBe(0);
  });

  it("loads the rows and stores raw_json as jsonb objects, not JSON string scalars", async () => {
    const r = runLoader([]);
    expect(r.status, `${r.stdout}\n${r.stderr}`).toBe(0);
    const rows = await sql`
      select transaction_id, jsonb_typeof(raw_json) as shape, raw_json->>'k' as k
      from dynastyff.transactions order by transaction_id`;
    expect(rows.map((row) => row.shape)).toEqual(["object", "object"]);
    expect(rows.map((row) => row.k)).toEqual(["1", "2"]);
  });
});
