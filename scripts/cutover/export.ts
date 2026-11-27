// Exports auth users and identities (both sources) and todaily's public tables and sequences into a dump directory.
// Usage: tsx scripts/cutover/export.ts --source todaily|dynastyff [--out .secrets/dumps/<name>] [--local]
// Prints the manifest counts only. Never prints emails or row contents.
import { rmSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { type Manifest, printTable, reportError, writeJson, writeTable } from "./lib/io";
import * as sql from "./lib/sql";
import { disposeRunner, type Runner, runnerFor } from "./lib/runner";
import { num, str, type Row } from "./lib/types";

// Project refs of the two old hosted projects (PLAYBOOK §5).
const REFS = {
  todaily: "cvruvstftjwsanfbxfpd",
  dynastyff: "ulpinnywqncihutsuvtq",
} as const;

const PAGE = 5000;

type Source = keyof typeof REFS;

async function jsonArray(run: Runner, text: string): Promise<unknown[]> {
  const rows: Row[] = await run(text);
  if (rows.length === 0) return [];
  const j = rows[0]?.j;
  if (!Array.isArray(j)) throw new Error("export query did not return a JSON array");
  return j;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      source: { type: "string" },
      out: { type: "string" },
      local: { type: "boolean", default: false },
    },
    strict: true,
  });
  const source = values.source;
  if (source !== "todaily" && source !== "dynastyff") throw new Error("--source must be todaily or dynastyff");
  const out = values.out ?? path.join(".secrets", "dumps", source);
  const ref = REFS[source as Source];
  const run = runnerFor(values.local ? { local: true } : { local: false, ref });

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

    let sequenceCount = 0;
    if (source === "todaily") {
      rmSync(path.join(out, "tables"), { recursive: true, force: true });
      const pkRows = await run(sql.PUBLIC_PRIMARY_KEYS_SQL);
      const pk = new Map<string, string[]>();
      for (const row of pkRows) {
        const table = str(row.table_name);
        pk.set(table, [...(pk.get(table) ?? []), str(row.column_name)]);
      }
      const tables = await run(sql.PUBLIC_TABLES_SQL);
      for (const row of tables) {
        const table = str(row.table_name);
        const total = num((await run(sql.countSql("public", table)))[0]?.n ?? 0);
        const order = (pk.get(table) ?? []).map((c) => sql.quoteIdent(c)).join(", ") || "ctid";
        const exported: unknown[] = [];
        for (let offset = 0; offset < total; offset += PAGE) {
          exported.push(...(await jsonArray(run, sql.pageSql("public", table, order, PAGE, offset))));
        }
        if (exported.length !== total) {
          throw new Error(`table ${table}: exported ${exported.length} rows, counted ${total} (source changed?)`);
        }
        writeTable(out, table, exported);
        counts[table] = exported.length;
      }
      const sequences = await run(sql.SEQUENCES_SQL);
      sequenceCount = sequences.length;
      writeJson(path.join(out, "sequences.json"), sequences);
    }

    const manifest: Manifest = {
      source,
      ref: values.local ? "local" : ref,
      exportedAt: new Date().toISOString(),
      counts,
      sequences: sequenceCount,
    };
    writeJson(path.join(out, "manifest.json"), manifest);
    printTable(
      ["table", "rows"],
      Object.entries(counts).map(([name, n]) => [name, n]),
    );
    console.log(`dump written to ${out}`);
  } finally {
    await disposeRunner();
  }
}

main().catch((err: unknown) => {
  reportError(err, [process.env.SUPABASE_ACCESS_TOKEN]);
  process.exitCode = 1;
});
