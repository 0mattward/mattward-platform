// Loads a SQLite copy of TradeViewer's app.db into the dynastyff schema (PLAYBOOK T2.5; cutover D5-D6).
// Usage: tsx scripts/cutover/load-dynastyff.ts --sqlite <copy of app.db> --target local|prod [--dry-run]
//        [--seed <n>] [--allow-any-dump-dir]   (--allow-any-dump-dir only with --target local)
//
// Order of work: (1) preflight, read-only on both sides: table set, column sets, account-key census, empty target.
// Nothing is written unless every check passes; --dry-run stops there. (2) One transaction: every row inserted in FK
// order (batches of 1,000), identity sequences reset past the copied maximum, then verification (row counts and 5
// seeded sample rows per table). Any failure rolls the whole load back. Prints table names, counts and column names
// only, never row values, emails or ids. Exit 1 on any failure.
//
// prod reads DYNASTYFF_LOAD_DB_URL from the secrets file (lib/env.ts) and only accepts a snapshot under a .secrets
// folder. local uses LOCAL_DB_URL, else postgresql://postgres:postgres@127.0.0.1:54322/postgres.
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import postgres from "postgres";
import {
  type AccountKey,
  buildLoadPlan,
  censusOf,
  censusProblems,
  convertValue,
  dropReason,
  mismatchedColumns,
  parseLoadArgs,
  type PlannedColumn,
  type SourceTable,
  sampleIndexes,
  seededRandom,
  type TablePlan,
  type TargetTable,
} from "./lib/dynastyff";
import { assertSecretsSource, mainCheckoutRoot, required } from "./lib/env";
import { dbErrorFrom } from "./lib/errors";
import { assertDumpDir, printTable, reportError, setErrorDir } from "./lib/io";
import { type FkEdge, qualified, quoteIdent, quoteLiteral } from "./lib/sql";
import { num, type Row } from "./lib/types";

const SCHEMA = "dynastyff";
const BATCH_ROWS = 1000;
const SAMPLES_PER_TABLE = 5;
const LOCAL_DEFAULT_URL = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const COLUMNS_SQL = `
select c.table_name::text as table_name, c.column_name::text as column_name, c.data_type::text as data_type,
  (c.is_nullable = 'YES') as nullable, (c.is_identity = 'YES') as identity,
  (c.is_generated <> 'NEVER') as generated, (c.column_default is not null) as has_default
from information_schema.columns c
join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
where c.table_schema = 'dynastyff' and t.table_type = 'BASE TABLE'
order by c.table_name, c.ordinal_position`;

const PRIMARY_KEY_SQL = `
select cl.relname::text as table_name, a.attname::text as column_name, u.ord::int as pos
from pg_constraint k
join pg_class cl on cl.oid = k.conrelid
join pg_namespace ns on ns.oid = cl.relnamespace
cross join lateral unnest(k.conkey) with ordinality as u(attnum, ord)
join pg_attribute a on a.attrelid = cl.oid and a.attnum = u.attnum
where ns.nspname = 'dynastyff' and k.contype = 'p'
order by 1, 3`;

// Foreign keys of dynastyff (child -> parent). Every key counts for the load order, including composite ones
// (trade_value_sides -> trade_values). Account keys are the single-column keys that reference auth.users.
const FOREIGN_KEYS_SQL = `
select cl.relname::text as child, a.attname::text as child_col, pr.relname::text as parent,
  pn.nspname::text as parent_schema, array_length(k.conkey, 1)::int as width
from pg_constraint k
join pg_class cl on cl.oid = k.conrelid
join pg_namespace ns on ns.oid = cl.relnamespace
join pg_class pr on pr.oid = k.confrelid
join pg_namespace pn on pn.oid = pr.relnamespace
join pg_attribute a on a.attrelid = cl.oid and a.attnum = k.conkey[1]
where k.contype = 'f' and ns.nspname = 'dynastyff'`;

const IDENTITY_SQL = `
select table_name::text as table_name, column_name::text as column_name
from information_schema.columns
where table_schema = 'dynastyff' and is_identity = 'YES'
order by 1, 2`;

interface ColumnRow {
  table_name: string;
  column_name: string;
  data_type: string;
  nullable: boolean;
  identity: boolean;
  generated: boolean;
  has_default: boolean;
}

interface PkRow {
  table_name: string;
  column_name: string;
  pos: number;
}

interface FkRow {
  child: string;
  child_col: string;
  parent: string;
  parent_schema: string;
  width: number;
}

function readSourceSchema(db: DatabaseSync): SourceTable[] {
  const names = db
    .prepare("select name from sqlite_master where type = 'table' and name not like 'sqlite_%' order by name")
    .all() as { name: string }[];
  return names.map(({ name }) => {
    const cols = db.prepare(`pragma table_info(${quoteIdent(name)})`).all() as { name: string }[];
    return { name, columns: cols.map((c) => c.name) };
  });
}

/** Every row of one planned table, converted to target values and keyed by planned column name. Read-only. */
function readConverted(db: DatabaseSync, tp: TablePlan): Record<string, unknown>[] {
  const select = tp.columns
    .map((c) => (c.from === "rowid" ? `rowid as ${quoteIdent(c.name)}` : quoteIdent(c.name)))
    .join(", ");
  const raw = db.prepare(`select ${select} from ${quoteIdent(tp.table)}`).all() as Record<string, unknown>[];
  return raw.map((row) => {
    const out: Record<string, unknown> = {};
    for (const c of tp.columns) out[c.name] = convertValue(row[c.name], c.kind, `${tp.table}.${c.name}`);
    return out;
  });
}

interface Introspection {
  target: TargetTable[];
  fkEdges: FkEdge[];
  accountKeys: AccountKey[];
  identity: { table: string; column: string }[];
}

async function introspect(sql: postgres.Sql): Promise<Introspection> {
  const columns = (await sql.unsafe(COLUMNS_SQL)) as unknown as ColumnRow[];
  const pks = (await sql.unsafe(PRIMARY_KEY_SQL)) as unknown as PkRow[];
  const fks = (await sql.unsafe(FOREIGN_KEYS_SQL)) as unknown as FkRow[];
  const identityRows = (await sql.unsafe(IDENTITY_SQL)) as unknown as { table_name: string; column_name: string }[];

  const byTable = new Map<string, TargetTable>();
  for (const c of columns) {
    let t = byTable.get(c.table_name);
    if (!t) {
      t = { name: c.table_name, columns: [], primaryKey: [] };
      byTable.set(c.table_name, t);
    }
    t.columns.push({
      name: c.column_name,
      dataType: c.data_type,
      nullable: Boolean(c.nullable),
      identity: Boolean(c.identity),
      hasDefault: Boolean(c.has_default),
      generated: Boolean(c.generated),
    });
  }
  for (const pk of pks) byTable.get(pk.table_name)?.primaryKey.push(pk.column_name);

  const fkEdges: FkEdge[] = [];
  const accountKeys: AccountKey[] = [];
  for (const fk of fks) {
    if (fk.parent_schema === SCHEMA) fkEdges.push({ child: fk.child, parent: fk.parent });
    if (fk.parent_schema === "auth" && fk.parent === "users" && fk.width === 1) {
      accountKeys.push({ table: fk.child, column: fk.child_col });
    }
  }
  return {
    target: [...byTable.values()],
    fkEdges,
    accountKeys,
    identity: identityRows.map((r) => ({ table: r.table_name, column: r.column_name })),
  };
}

async function rowCount(sql: postgres.Sql | postgres.TransactionSql, table: string): Promise<number> {
  const rows = (await sql.unsafe(`select count(*)::int as n from ${qualified(SCHEMA, table)}`)) as unknown as Row[];
  return num(rows[0]?.n ?? 0);
}

/** A $n placeholder cast to the column's own type, so the server never has to guess a parameter type. */
function placeholder(index: number, dataType: string): string {
  return `$${index}::${dataType}`;
}

interface Prepared {
  plan: TablePlan;
  /** Every source row (before drops), for the census. */
  all: Record<string, unknown>[];
  /** Rows to load after the drops. */
  rows: Record<string, unknown>[];
  dropped: { accountKey: number; transaction: number };
}

async function insertRows(tx: postgres.TransactionSql, tp: TablePlan, rows: readonly Record<string, unknown>[]): Promise<void> {
  const columnList = tp.columns.map((c) => quoteIdent(c.name)).join(", ");
  for (let start = 0; start < rows.length; start += BATCH_ROWS) {
    const params: unknown[] = [];
    const tuples = rows.slice(start, start + BATCH_ROWS).map((row) => {
      const cells = tp.columns.map((c) => {
        params.push(row[c.name]);
        return placeholder(params.length, c.dataType);
      });
      return `(${cells.join(", ")})`;
    });
    await tx.unsafe(
      `insert into ${qualified(SCHEMA, tp.table)} (${columnList}) values ${tuples.join(", ")}`,
      params as postgres.ParameterOrJSON<never>[],
    );
  }
}

export interface ReportLine {
  table: string;
  expected: number;
  target: number;
  samples: number;
  mismatched: string[];
}

async function verifyTable(
  tx: postgres.TransactionSql,
  tp: TablePlan,
  rows: readonly Record<string, unknown>[],
  rand: () => number,
): Promise<ReportLine> {
  const target = await rowCount(tx, tp.table);
  const byName = new Map(tp.columns.map((c) => [c.name, c]));
  const matchBy = tp.matchColumns.map((name) => byName.get(name) as PlannedColumn);
  const mismatched = new Set<string>();
  const samples = sampleIndexes(rows.length, SAMPLES_PER_TABLE, rand);
  for (const index of samples) {
    const source = rows[index] as Record<string, unknown>;
    const params: unknown[] = [];
    const clauses = matchBy.map((c) => {
      const value = source[c.name];
      params.push(value);
      const ph = placeholder(params.length, c.dataType);
      return value === null ? `${quoteIdent(c.name)} is not distinct from ${ph}` : `${quoteIdent(c.name)} = ${ph}`;
    });
    const where = clauses.length > 0 ? clauses.join(" and ") : "true";
    const found = (await tx.unsafe(
      `select * from ${qualified(SCHEMA, tp.table)} where ${where} limit 1`,
      params as postgres.ParameterOrJSON<never>[],
    )) as unknown as Row[];
    for (const name of mismatchedColumns(found[0], source, tp.columns)) mismatched.add(name);
  }
  return { table: tp.table, expected: rows.length, target, samples: samples.length, mismatched: [...mismatched].sort() };
}

function reportPasses(line: ReportLine): boolean {
  return line.expected === line.target && line.mismatched.length === 0;
}

function printReport(lines: readonly ReportLine[]): void {
  printTable(
    ["table", "expected rows", "target rows", "samples", "result", "mismatched columns"],
    lines.map((l) => [l.table, l.expected, l.target, l.samples, reportPasses(l) ? "PASS" : "FAIL", l.mismatched.join(", ") || "-"]),
  );
}

class VerificationFailed extends Error {
  constructor() {
    super("verification failed: the whole load was rolled back, nothing was committed");
  }
}

/** Values to redact from anything printed: the target URL and its password, once known. */
let runSecrets: (string | undefined)[] = [];

function targetUrl(target: "local" | "prod"): string {
  if (target === "local") return process.env.LOCAL_DB_URL || LOCAL_DEFAULT_URL;
  assertSecretsSource("dynastyff load to prod");
  return required("DYNASTYFF_LOAD_DB_URL");
}

function passwordOf(url: string): string | undefined {
  try {
    return new URL(url).password || undefined;
  } catch {
    return undefined;
  }
}

async function preflightAccountKeys(
  sql: postgres.Sql,
  prepared: ReadonlyMap<string, Prepared>,
  keys: readonly AccountKey[],
  targetTables: readonly TargetTable[],
): Promise<string[]> {
  const issues: string[] = [];
  const census: (string | number)[][] = [];
  const candidate = new Set<string>();
  for (const key of keys) {
    const entry = prepared.get(key.table);
    if (!entry) continue;
    for (const row of entry.all) {
      const v = row[key.column];
      if (typeof v === "string" && UUID_SHAPE.test(v)) candidate.add(v.toLowerCase());
    }
  }
  const present = new Set<string>();
  if (candidate.size > 0) {
    const rows = (await sql.unsafe("select id::text as id from auth.users where id = any($1::uuid[])", [
      [...candidate],
    ] as postgres.ParameterOrJSON<never>[])) as unknown as { id: string }[];
    for (const r of rows) present.add(r.id.toLowerCase());
  }
  for (const key of keys) {
    const entry = prepared.get(key.table);
    if (!entry) continue;
    const values = entry.all.map((r) => r[key.column]);
    const counts = censusOf(values);
    const missing = values.filter(
      (v) => typeof v === "string" && UUID_SHAPE.test(v) && !present.has(v.toLowerCase()),
    ).length;
    const nullable = targetTables.find((t) => t.name === key.table)?.columns.find((c) => c.name === key.column)?.nullable ?? false;
    const label = `${key.table}.${key.column}`;
    census.push([label, counts.empty, counts.null, counts.invalid, counts.uuid, missing]);
    issues.push(...censusProblems(label, counts, missing, nullable));
  }
  if (census.length > 0) {
    console.log("account-key census (counts only; '' rows are dropped):");
    printTable(["column", "empty ('')", "null", "not uuid", "uuid", "uuid not in auth.users"], census);
  }
  return issues;
}

async function main(argv: string[]): Promise<void> {
  const opts = parseLoadArgs(argv);
  const url = targetUrl(opts.target);
  const secrets = [url, passwordOf(url)];
  runSecrets = secrets;

  const errorDir = opts.allowAny
    ? path.join(os.tmpdir(), "dynastyff-load")
    : path.join(mainCheckoutRoot(), ".secrets", "dumps");
  assertDumpDir(errorDir, { local: opts.target === "local", allowAny: opts.allowAny });
  setErrorDir(errorDir);
  if (opts.target === "prod") assertDumpDir(path.dirname(opts.sqlite), { local: false, allowAny: false });
  if (!existsSync(opts.sqlite)) throw new Error("SQLite file not found");

  const source = new DatabaseSync(opts.sqlite, { readOnly: true });
  const sql = postgres(url, { max: 1, prepare: false, onnotice: () => undefined, connect_timeout: 10 });
  try {
    console.log(`target: ${opts.target}${opts.dryRun ? " (dry run)" : ""}; source: ${path.basename(opts.sqlite)}`);

    // (a) table set and (b) column sets.
    const intro = await introspect(sql);
    const sourceSchema = readSourceSchema(source);
    const plan = buildLoadPlan({ source: sourceSchema, target: intro.target, fkEdges: intro.fkEdges, accountKeys: intro.accountKeys });
    console.log(
      `tables: ${sourceSchema.length} in source, ${plan.tables.length} mapped to dynastyff, ` +
        `${plan.absent.length} dynastyff table(s) absent from the source (left empty): ${plan.absent.join(", ") || "-"}`,
    );
    if (plan.problems.length > 0) {
      for (const p of plan.problems) console.error(`preflight: ${p}`);
      throw new Error(`preflight failed: ${plan.problems.length} table or column problem(s)`);
    }

    // Read and convert every mapped table once. Conversion errors stop here, before any write.
    const prepared = new Map<string, Prepared>();
    for (const tp of plan.tables) {
      const all = readConverted(source, tp);
      prepared.set(tp.table, { plan: tp, all, rows: all, dropped: { accountKey: 0, transaction: 0 } });
    }

    // (c) account-key census (every source row) and the auth.users existence check.
    const keyIssues = await preflightAccountKeys(sql, prepared, intro.accountKeys, intro.target);
    if (keyIssues.length > 0) {
      for (const p of keyIssues) console.error(`preflight: ${p}`);
      throw new Error(`preflight failed: ${keyIssues.length} account-key problem(s)`);
    }

    // Drops: '' account keys, then the children of dropped transactions.
    const droppedTransactions = new Set<string>();
    const transactions = prepared.get("transactions");
    if (transactions) {
      for (const row of transactions.rows) {
        if (dropReason(row, transactions.plan.accountKeys, new Set()) === "account-key-empty") {
          droppedTransactions.add(String(row.transaction_id));
        }
      }
    }
    for (const entry of prepared.values()) {
      const kept: Record<string, unknown>[] = [];
      for (const row of entry.all) {
        const reason = dropReason(row, entry.plan.accountKeys, droppedTransactions);
        if (reason === "account-key-empty") entry.dropped.accountKey += 1;
        else if (reason === "transaction-dropped") entry.dropped.transaction += 1;
        else kept.push(row);
      }
      entry.rows = kept;
    }

    // (d) the target must be empty.
    const nonEmpty: string[] = [];
    for (const t of intro.target) {
      const n = await rowCount(sql, t.name);
      if (n > 0) nonEmpty.push(`${t.name} (${n} rows)`);
    }
    if (nonEmpty.length > 0) {
      console.error(`target not empty: ${nonEmpty.join(", ")}`);
      throw new Error("the dynastyff tables on the target must be empty before a load");
    }

    printTable(
      ["table", "source rows", "to load", "dropped: account key ''", "dropped: transaction gone", "defaulted columns"],
      plan.tables.map((tp) => {
        const p = prepared.get(tp.table) as Prepared;
        return [tp.table, p.all.length, p.rows.length, p.dropped.accountKey, p.dropped.transaction, tp.defaulted.join(", ") || "-"];
      }),
    );

    if (opts.dryRun) {
      console.log("dry run: preflight passed; nothing was written");
      return;
    }

    // (2) load, reset sequences and verify in ONE transaction. Any failure rolls everything back.
    const rand = seededRandom(opts.seed);
    const report: ReportLine[] = [];
    try {
      await sql.begin(async (tx) => {
        // Exact double output for the verification reads (extra_float_digits 0 prints 15 digits and loses bits).
        await tx.unsafe("set local extra_float_digits = 3");
        for (const tp of plan.tables) await insertRows(tx, tp, (prepared.get(tp.table) as Prepared).rows);
        for (const id of intro.identity) {
          await tx.unsafe(
            `select setval(pg_get_serial_sequence(${quoteLiteral(`${SCHEMA}.${id.table}`)}, ${quoteLiteral(id.column)}), ` +
              `coalesce((select max(${quoteIdent(id.column)}) from ${qualified(SCHEMA, id.table)}), 0) + 1, false)`,
          );
        }
        for (const tp of plan.tables) {
          report.push(await verifyTable(tx, tp, (prepared.get(tp.table) as Prepared).rows, rand));
        }
        for (const table of plan.absent) {
          const n = await rowCount(tx, table);
          report.push({ table, expected: 0, target: n, samples: 0, mismatched: [] });
        }
        if (!report.every(reportPasses)) throw new VerificationFailed();
      });
    } catch (err) {
      if (report.length > 0) printReport(report);
      if (err instanceof VerificationFailed) throw err;
      throw dbErrorFrom(err, secrets);
    }
    printReport(report);
    console.log(`load to ${opts.target} committed: ${report.length} tables verified`);
  } finally {
    await sql.end({ timeout: 5 });
    source.close();
  }
}

main(process.argv.slice(2)).catch((err: unknown) => {
  reportError(err, runSecrets);
  process.exitCode = 1;
});
