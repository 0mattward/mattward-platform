// Loads a merged auth dump and a todaily dump into a target: a new hosted project (--target <ref>) or the local stack.
// Usage: tsx scripts/cutover/import.ts (--target <ref> | --local [--force-local]) --merge <dir> --todaily <dir>
//
// Steps: refuse a non-empty target (--force-local truncates it, local only), auth.users, auth.identities, then the
// todaily tables in foreign key order. Each batch is its own transaction in replica mode (see lib/sql.ts), so a
// failure part-way leaves earlier batches committed: rerun against a fresh target. Then sequences are reset and
// counts and foreign keys are verified. Prints counts and names only; exits 1 on any mismatch.
import { readdirSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { required } from "./lib/env";
import { printTable, readJson, reportError } from "./lib/io";
import { type AuthIdentity, type AuthUser } from "./lib/merge";
import { disposeRunner, type Runner, runnerFor } from "./lib/runner";
import * as sql from "./lib/sql";
import { type Row, num, str } from "./lib/types";
import type { Manifest } from "./lib/io";

// The old projects must never be import targets (PLAYBOOK §5).
const OLD_REFS = ["cvruvstftjwsanfbxfpd", "ulpinnywqncihutsuvtq"];
const PROJECT_REF = /^[a-z0-9]{20}$/;

type TargetColumnRow = { table_schema: string; table_name: string; column_name: string; is_generated: string };

interface Check {
  table: string;
  expected: number;
  actual: number;
}

async function countOf(run: Runner, schema: string, table: string): Promise<number> {
  const rows = await run(sql.countSql(schema, table));
  return num(rows[0]?.n ?? 0);
}

async function loadBatches(
  run: Runner,
  label: string,
  schema: string,
  table: string,
  rows: readonly Row[],
  columns: readonly sql.InsertColumn[],
): Promise<void> {
  if (rows.length === 0) return;
  const batches = sql.batchRows(rows);
  for (const batch of batches) {
    await run(sql.buildInsert(schema, table, columns, sql.jsonbLiteral(batch)));
  }
  console.log(`${label}: ${rows.length} rows in ${batches.length} batch(es)`);
}

function reportPlan(label: string, plan: sql.ColumnPlan): void {
  if (plan.dropped.length > 0) console.log(`${label}: source keys not loaded (not writable in target): ${plan.dropped.join(", ")}`);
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
    },
    strict: true,
  });
  if (values.local === (values.target !== undefined)) throw new Error("pass exactly one of --target <ref> or --local");
  if (values["force-local"] && !values.local) throw new Error("--force-local is only valid with --local");
  if (values.target !== undefined) {
    if (!PROJECT_REF.test(values.target)) throw new Error("invalid --target ref");
    if (OLD_REFS.includes(values.target)) throw new Error("refusing to import into an old project");
    required("SUPABASE_ACCESS_TOKEN");
  }
  if (!values.merge || !values.todaily) throw new Error("usage: --merge <dir> --todaily <dir>");
  const mergeDir = values.merge;
  const todailyDir = values.todaily;

  const run = runnerFor(values.local ? { local: true } : { local: false, ref: values.target ?? "" });
  try {
    // Inputs.
    const users = readJson<AuthUser[]>(path.join(mergeDir, "users.json"));
    const identities = readJson<AuthIdentity[]>(path.join(mergeDir, "identities.json"));
    const mergeSummary = readJson<Record<string, number>>(path.join(mergeDir, "summary.json"));
    if (mergeSummary.merged_users !== users.length) throw new Error("users.json does not match the merge summary");
    const manifest = readJson<Manifest>(path.join(todailyDir, "manifest.json"));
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
    const colsOf = (schema: string, table: string) =>
      targetCols
        .filter((c) => c.table_schema === schema && c.table_name === table)
        .map((c) => ({ name: c.column_name, generated: c.is_generated === "ALWAYS" }));

    // Target must be empty, unless this is a local rehearsal that asks to be wiped.
    const nonEmpty: string[] = [];
    const pairs: [string, string][] = [
      ["auth", "users"],
      ["auth", "identities"],
      ...targetTables.map((t): [string, string] => ["todaily", t]),
    ];
    for (const [schema, table] of pairs) {
      const n = await countOf(run, schema, table);
      if (n > 0) nonEmpty.push(`${schema}.${table}`);
    }
    if (nonEmpty.length > 0) {
      if (!(values.local && values["force-local"])) {
        throw new Error(`target is not empty (${nonEmpty.join(", ")}); refusing to import`);
      }
      await run(sql.truncateSql(["users", "identities"], targetTables));
      console.log(`local target truncated (${nonEmpty.length} non-empty tables)`);
    }

    // auth.users and auth.identities.
    const usersKeys = new Set(users.flatMap((u) => Object.keys(u)));
    const authUsers = sql.authUserColumns(colsOf("auth", "users"), usersKeys);
    reportPlan("auth.users", authUsers.plan);
    await loadBatches(run, "auth.users", "auth", "users", users, authUsers.columns);

    const identityKeys = new Set(identities.flatMap((i) => Object.keys(i)));
    const identityPlan = sql.planColumns(colsOf("auth", "identities"), identityKeys);
    reportPlan("auth.identities", identityPlan);
    await loadBatches(run, "auth.identities", "auth", "identities", identities, sql.plainColumns(identityPlan.columns));

    // todaily tables, parents first.
    const edges = (await run(sql.TODAILY_FK_EDGES_SQL)).map((r) => ({ child: str(r.child), parent: str(r.parent) }));
    const order = sql.fkOrder(targetTables, edges);
    for (const table of order) {
      const rows = tableRows.get(table) ?? [];
      const plan = sql.planColumns(colsOf("todaily", table), sql.keyUnion(rows));
      reportPlan(`todaily.${table}`, plan);
      await loadBatches(run, `todaily.${table}`, "todaily", table, rows, sql.plainColumns(plan.columns));
    }

    // Sequences: every identity or serial column in todaily follows its maximum value.
    for (const row of await run(sql.IDENTITY_COLUMNS_SQL)) {
      await run(sql.sequenceResetSql("todaily", str(row.table_name), str(row.column_name)));
    }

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
      console.error(`FAIL: ${failed.length} check(s) mismatched`);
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
