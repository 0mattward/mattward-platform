// Exports auth users and identities (both sources) and todaily's public tables into a dump directory.
// Usage: tsx scripts/cutover/export.ts --source todaily|dynastyff [--out .secrets/dumps/<name>] [--local]
// Prints per-table exported and live counts only. Never prints emails or row contents. The manifest is deleted at the
// start and written last, so a failed run leaves no manifest behind.
import { rmSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { assertSecretsSource } from "./lib/env";
import { assertDumpDir, type Manifest, printTable, reportError, setErrorDir, writeJson, writeTable } from "./lib/io";
import { disposeRunner, type Runner, runnerFor } from "./lib/runner";
import * as sql from "./lib/sql";
import { num, str, type Row } from "./lib/types";

// Project refs of the two old hosted projects (PLAYBOOK §5).
const REFS = {
  todaily: "cvruvstftjwsanfbxfpd",
  dynastyff: "ulpinnywqncihutsuvtq",
} as const;

// Rows per page. Small enough to keep each Management API response well under its size limits.
const PAGE = 1000;

type Source = keyof typeof REFS;

async function jsonArray(run: Runner, text: string): Promise<unknown[]> {
  const rows: Row[] = await run(text);
  if (rows.length === 0) return [];
  const j = rows[0]?.j;
  if (!Array.isArray(j)) throw new Error("export query did not return a JSON array");
  return j;
}

async function liveCount(run: Runner, schema: string, table: string): Promise<number> {
  return num((await run(sql.countSql(schema, table)))[0]?.n ?? 0);
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      source: { type: "string" },
      out: { type: "string" },
      local: { type: "boolean", default: false },
      "allow-any-dump-dir": { type: "boolean", default: false },
    },
    strict: true,
  });
  const source = values.source;
  if (source !== "todaily" && source !== "dynastyff") throw new Error("--source must be todaily or dynastyff");
  const out = values.out ?? path.join(".secrets", "dumps", source);
  assertDumpDir(out, { local: values.local, allowAny: values["allow-any-dump-dir"] });
  setErrorDir(out);
  if (values.local) assertSecretsSource("export --local");
  const ref = REFS[source as Source];
  const run = runnerFor(values.local ? { local: true } : { local: false, ref });

  // A failed run must not leave a manifest that looks complete.
  rmSync(path.join(out, "manifest.json"), { force: true });

  try {
    const triggers = (await run(sql.AUTH_TRIGGERS_SQL))[0] ?? {};
    if (num(triggers.n ?? 0) > 0) {
      throw new Error(
        `auth has user trigger(s) (${str(triggers.names)}); an import would not replay them. Refusing to export.`,
      );
    }

    const users = await jsonArray(run, sql.AUTH_USERS_SQL);
    const identities = await jsonArray(run, sql.AUTH_IDENTITIES_SQL);
    writeJson(path.join(out, "auth_users.json"), users);
    writeJson(path.join(out, "auth_identities.json"), identities);
    const counts: Record<string, number> = { auth_users: users.length, auth_identities: identities.length };
    const report: [string, number, number][] = [];
    report.push(["auth.users", users.length, await liveCount(run, "auth", "users")]);
    report.push(["auth.identities", identities.length, await liveCount(run, "auth", "identities")]);

    const columnTypes: Record<string, { name: string; type: string }[]> = {};
    if (source === "todaily") {
      rmSync(path.join(out, "tables"), { recursive: true, force: true });
      const pkRows = await run(sql.PUBLIC_PRIMARY_KEYS_SQL);
      const pk = new Map<string, string[]>();
      for (const row of pkRows) {
        const table = str(row.table_name);
        pk.set(table, [...(pk.get(table) ?? []), str(row.column_name)]);
      }
      const colRows = await run(sql.PUBLIC_COLUMNS_SQL);
      const columns = new Map<string, { name: string; type: string }[]>();
      for (const row of colRows) {
        const table = str(row.table_name);
        columns.set(table, [...(columns.get(table) ?? []), { name: str(row.column_name), type: str(row.data_type) }]);
      }
      const tables = await run(sql.PUBLIC_TABLES_SQL);
      for (const row of tables) {
        const table = str(row.table_name);
        const keys = pk.get(table) ?? [];
        if (keys.length === 0) throw new Error(`table ${table} has no primary key; export refuses to page it`);
        const orderBy = keys.map((c) => sql.quoteIdent(c)).join(", ");
        const cols = columns.get(table) ?? [];
        columnTypes[table] = cols;
        const selectList = sql.exportSelectList(cols);
        const exported: unknown[] = [];
        for (let offset = 0; ; offset += PAGE) {
          const page = await jsonArray(run, sql.pageSql("public", table, selectList, orderBy, PAGE, offset));
          exported.push(...page);
          if (page.length < PAGE) break;
        }
        writeTable(out, table, exported);
        counts[table] = exported.length;
        report.push([`public.${table}`, exported.length, await liveCount(run, "public", table)]);
      }
    }

    printTable(
      ["table", "exported", "live", "status"],
      report.map(([name, exported, live]) => [name, exported, live, exported === live ? "ok" : "MISMATCH"]),
    );
    const mismatched = report.filter(([, exported, live]) => exported !== live);
    if (mismatched.length > 0) {
      throw new Error(`${mismatched.length} table(s) changed during export (exported differs from live); no manifest written`);
    }

    const manifest: Manifest = {
      source,
      ref: values.local ? "local" : ref,
      exportedAt: new Date().toISOString(),
      counts,
      columnTypes,
    };
    writeJson(path.join(out, "manifest.json"), manifest);
    console.log(`dump written to ${out}`);
  } finally {
    await disposeRunner();
  }
}

main().catch((err: unknown) => {
  reportError(err, [process.env.SUPABASE_ACCESS_TOKEN]);
  process.exitCode = 1;
});
