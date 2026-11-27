// Loads a merged auth dump and a todaily dump into a target: a new hosted project (--target <ref>) or the local stack.
// Usage: tsx scripts/cutover/import.ts (--target <ref> | --local [--force-local]) --merge <dir> --todaily <dir> [--dry-run]
//
// Order of work: read and check everything first (table sets, column types, schema, serial columns, target empty), so a
// refusal writes nothing. Then ALL inserts (auth.users, auth.identities, every todaily table in FK order) go in ONE
// request: begin; replica mode; inserts; commit. The request body must be at most MAX_SINGLE_TX_BYTES (default 8 MB),
// counted as Buffer.byteLength(JSON.stringify({ query })), the bytes the Management API actually receives. --dry-run runs
// every check and the size test against the target (read-only queries) and stops before the load.
//
// Atomicity: after an error, the simple-query protocol skips the rest of the script, so COMMIT never runs and the
// transaction rolls back. A timeout or a dropped connection is ambiguous: the commit may or may not have happened. After
// any import error, check the target counts (RUNBOOK C7): all zero means nothing was committed and the import may be
// rerun; anything non-zero means R1.
//
// Afterwards: counts and foreign keys are verified. Prints counts and names only; exits 1 on any mismatch.
import { readdirSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { assertSecretsSource, required } from "./lib/env";
import { assertDumpDir, printTable, readJson, reportError, setErrorDir, type Manifest } from "./lib/io";
import { type AuthIdentity, type AuthUser } from "./lib/merge";
import { disposeRunner, type Runner, runnerFor } from "./lib/runner";
import * as sql from "./lib/sql";
import { type Row, num, str } from "./lib/types";

// The old projects must never be import targets (PLAYBOOK §5).
const OLD_REFS = ["cvruvstftjwsanfbxfpd", "ulpinnywqncihutsuvtq"];
const PROJECT_REF = /^[a-z0-9]{20}$/;

type TargetColumnRow = {
  table_schema: string;
  table_name: string;
  column_name: string;
  is_generated: string;
  is_identity: string;
  is_nullable: string;
  has_default: string;
  data_type: string;
};

interface Check {
  table: string;
  expected: number;
  actual: number;
}

async function countOf(run: Runner, schema: string, table: string): Promise<number> {
  const rows = await run(sql.countSql(schema, table));
  return num(rows[0]?.n ?? 0);
}

function reportPlan(label: string, plan: sql.ColumnPlan): void {
  if (plan.dropped.length > 0) console.log(`${label}: allowed source keys not loaded: ${plan.dropped.join(", ")}`);
  if (plan.missing.length > 0) console.log(`${label}: target columns not in source (defaults used): ${plan.missing.join(", ")}`);
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      target: { type: "string" },
      local: { type: "boolean", default: false },
      "force-local": { type: "boolean", default: false },
      merge: { type: "string" },
      todaily: { type: "string" },
      "dry-run": { type: "boolean", default: false },
      "allow-any-dump-dir": { type: "boolean", default: false },
    },
    strict: true,
  });
  if (values.local === (values.target !== undefined)) throw new Error("pass exactly one of --target <ref> or --local");
  if (values["force-local"] && !values.local) throw new Error("--force-local is only valid with --local");
  if (values.local) assertSecretsSource("import --local");
  if (values.target !== undefined) {
    if (!PROJECT_REF.test(values.target)) throw new Error("invalid --target ref");
    if (OLD_REFS.includes(values.target)) throw new Error("refusing to import into an old project");
    required("SUPABASE_ACCESS_TOKEN");
  }
  if (!values.merge || !values.todaily) throw new Error("usage: --merge <dir> --todaily <dir>");
  const mergeDir = values.merge;
  const todailyDir = values.todaily;
  const dumpOpts = { local: values.local, allowAny: values["allow-any-dump-dir"] };
  assertDumpDir(mergeDir, dumpOpts);
  assertDumpDir(todailyDir, dumpOpts);
  setErrorDir(todailyDir);
  const maxBytes = sql.maxSingleTxBytes(process.env.MAX_SINGLE_TX_BYTES);
  const dryRun = values["dry-run"];

  const run = runnerFor(values.local ? { local: true } : { local: false, ref: values.target ?? "" });
  try {
    // Inputs.
    const users = readJson<AuthUser[]>(path.join(mergeDir, "users.json"));
    const identities = readJson<AuthIdentity[]>(path.join(mergeDir, "identities.json"));
    const mergeSummary = readJson<Record<string, number>>(path.join(mergeDir, "summary.json"));
    if (mergeSummary.merged_users !== users.length) throw new Error("users.json does not match the merge summary");
    const manifest = readJson<Manifest>(path.join(todailyDir, "manifest.json"));
    if (!manifest.columnTypes) throw new Error("todaily manifest has no column types; re-export with export.ts");
    const tableNames = readdirSync(path.join(todailyDir, "tables"))
      .filter((f) => f.endsWith(".json"))
      .map((f) => f.slice(0, -".json".length))
      .sort();
    const tableRows = new Map<string, Row[]>();
    for (const table of tableNames) {
      const rows = readJson<Row[]>(path.join(todailyDir, "tables", `${table}.json`));
      if (rows.length !== manifest.counts[table]) throw new Error(`${table}: row count differs from the manifest`);
      tableRows.set(table, rows);
    }

    // Target shape. Table sets must match exactly.
    const targetCols = (await run(sql.TARGET_COLUMNS_SQL)) as unknown as TargetColumnRow[];
    const targetTables = (await run(sql.TARGET_TABLES_SQL)).map((r) => str(r.table_name)).sort();
    const dumpOnly = tableNames.filter((t) => !targetTables.includes(t));
    const targetOnly = targetTables.filter((t) => !tableNames.includes(t));
    if (dumpOnly.length > 0 || targetOnly.length > 0) {
      throw new Error(`table sets differ: dump only [${dumpOnly.join(", ")}], target only [${targetOnly.join(", ")}]`);
    }
    const colsOf = (schema: string, table: string): sql.TargetColumn[] =>
      targetCols
        .filter((c) => c.table_schema === schema && c.table_name === table)
        .map((c) => ({
          name: c.column_name,
          generated: c.is_generated === "ALWAYS",
          required: c.is_nullable === "NO" && c.has_default !== "true" && c.is_generated !== "ALWAYS" && c.is_identity !== "YES",
        }));
    const typesOf = (schema: string, table: string): Map<string, string> =>
      new Map(
        targetCols.filter((c) => c.table_schema === schema && c.table_name === table).map((c) => [c.column_name, c.data_type]),
      );

    // No serial or identity column in todaily: the load does not reset sequences (all keys are uuid).
    const sequenced = await run(sql.IDENTITY_COLUMNS_SQL);
    if (sequenced.length > 0) {
      const names = sequenced.map((r) => `${str(r.table_name)}.${str(r.column_name)}`).join(", ");
      throw new Error(`todaily has serial or identity columns (${names}); this import does not reset sequences`);
    }

    // Plans for every table, before anything is written. Problems name columns only. A table with no rows in the dump
    // is skipped at load time, so its NOT NULL columns cannot block it (dropped keys still do).
    const usersKeys = new Set(users.flatMap((u) => Object.keys(u)));
    const authUsers = sql.authUserColumns(colsOf("auth", "users"), usersKeys);
    const identityKeys = new Set(identities.flatMap((i) => Object.keys(i)));
    const identityPlan = sql.planColumns(colsOf("auth", "identities"), identityKeys);
    const edges = (await run(sql.TODAILY_FK_EDGES_SQL)).map((r) => ({ child: str(r.child), parent: str(r.parent) }));
    const order = sql.fkOrder(targetTables, edges);
    const todailyPlans = new Map<string, sql.ColumnPlan>();
    for (const table of order) {
      const keys = sql.keyUnion(tableRows.get(table) ?? []);
      todailyPlans.set(table, sql.planColumns(colsOf("todaily", table), keys));
    }
    const typeProblems = order.flatMap((table) => {
      const recorded = manifest.columnTypes?.[table];
      if (!recorded) return [`todaily.${table}: no column types recorded in the manifest`];
      return sql.typeProblems(`todaily.${table}`, recorded, typesOf("todaily", table));
    });
    const problems = [
      ...sql.schemaProblems("auth.users", authUsers.plan, sql.AUTH_ALLOWED_DROPPED.users, users.length === 0),
      ...sql.schemaProblems("auth.identities", identityPlan, sql.AUTH_ALLOWED_DROPPED.identities, identities.length === 0),
      ...[...todailyPlans].flatMap(([t, p]) => sql.schemaProblems(`todaily.${t}`, p, [], (tableRows.get(t) ?? []).length === 0)),
      ...typeProblems,
    ];
    if (problems.length > 0) {
      throw new Error(`schema check failed, nothing written:\n${problems.join("\n")}`);
    }

    // Target must be empty, unless this is a local rehearsal that asks to be wiped.
    const nonEmpty: string[] = [];
    const pairs: [string, string][] = [
      ["auth", "users"],
      ["auth", "identities"],
      ...targetTables.map((t): [string, string] => ["todaily", t]),
    ];
    for (const [schema, table] of pairs) {
      if ((await countOf(run, schema, table)) > 0) nonEmpty.push(`${schema}.${table}`);
    }
    const statements: string[] = [];
    if (nonEmpty.length > 0) {
      if (!(values.local && values["force-local"])) {
        throw new Error(`target is not empty (${nonEmpty.join(", ")}); refusing to import`);
      }
      statements.push(...sql.truncateStatements(["users", "identities"], targetTables));
      console.log(`local target will be truncated (${nonEmpty.length} non-empty tables), in the same transaction`);
    }

    // The single load: auth, then todaily in FK order.
    reportPlan("auth.users", authUsers.plan);
    reportPlan("auth.identities", identityPlan);
    if (users.length > 0) statements.push(sql.insertStatement("auth", "users", authUsers.columns, sql.jsonbLiteral(users)));
    if (identities.length > 0) {
      statements.push(
        sql.insertStatement("auth", "identities", sql.plainColumns(identityPlan.columns), sql.jsonbLiteral(identities)),
      );
    }
    for (const table of order) {
      const rows = tableRows.get(table) ?? [];
      const plan = todailyPlans.get(table);
      if (!plan) throw new Error(`no plan for todaily.${table}`);
      reportPlan(`todaily.${table}`, plan);
      if (rows.length === 0) continue;
      statements.push(sql.insertStatement("todaily", table, sql.plainColumns(plan.columns), sql.jsonbLiteral(rows)));
    }
    const script = sql.buildLoadScript(statements);
    // The bytes of the real request body (mgmt.ts sends JSON.stringify({ query })).
    const size = Buffer.byteLength(JSON.stringify({ query: script }));
    if (size > maxBytes) {
      throw new Error(
        `the request body is ${size} bytes, above MAX_SINGLE_TX_BYTES (${maxBytes}); nothing was written. ` +
          "The load is one transaction by design; raise the cap only after checking the data is that small.",
      );
    }
    if (dryRun) {
      console.log(`dry run: request body ${size} bytes (cap ${maxBytes}), ${statements.length} statement(s); nothing written`);
      return;
    }
    await run(script);
    console.log(`loaded in one transaction: request body ${size} bytes, ${statements.length} statement(s)`);

    // Verification: counts against the manifests, and every foreign key in todaily and auth must hold.
    const checks: Check[] = [
      { table: "auth.users", expected: users.length, actual: await countOf(run, "auth", "users") },
      { table: "auth.identities", expected: identities.length, actual: await countOf(run, "auth", "identities") },
    ];
    for (const table of tableNames) {
      checks.push({
        table: `todaily.${table}`,
        expected: manifest.counts[table] ?? 0,
        actual: await countOf(run, "todaily", table),
      });
    }
    const fkRows = await run(sql.FK_DETAIL_SQL);
    const fkChecks: Check[] = [];
    for (const row of fkRows) {
      const fk: sql.FkDetail = {
        childSchema: str(row.child_schema),
        childTable: str(row.child_table),
        childCols: (row.child_cols as string[]) ?? [],
        parentSchema: str(row.parent_schema),
        parentTable: str(row.parent_table),
        parentCols: (row.parent_cols as string[]) ?? [],
      };
      const orphans = num((await run(sql.orphanSql(fk)))[0]?.n ?? 0);
      fkChecks.push({ table: `fk ${fk.childSchema}.${fk.childTable}.${str(row.name)}`, expected: 0, actual: orphans });
    }

    const all = [...checks, ...fkChecks];
    const failed = all.filter((c) => c.expected !== c.actual);
    printTable(
      ["check", "expected", "actual", "status"],
      all.map((c) => [c.table, c.expected, c.actual, c.expected === c.actual ? "ok" : "MISMATCH"]),
    );
    if (failed.length > 0) {
      console.error(`FAIL: ${failed.length} check(s) mismatched; the load is committed, see RUNBOOK R1`);
      process.exitCode = 1;
    } else {
      console.log(`PASS: ${all.length} checks`);
    }
  } finally {
    await disposeRunner();
  }
}

main().catch((err: unknown) => {
  reportError(err, [process.env.SUPABASE_ACCESS_TOKEN]);
  process.exitCode = 1;
});
