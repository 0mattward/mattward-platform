import { createHash } from "node:crypto";
import path from "node:path";
import { parseArgs } from "node:util";
import { type FkEdge, fkOrder } from "./sql";

// Pure planning, conversion, census and verification helpers for the SQLite -> dynastyff loader (T2.5). No I/O here, so
// the unit tests cover it. Error messages name tables and columns only, never row values.

export type PgKind = "int" | "float" | "text" | "uuid" | "json" | "bytea";

/** Target column as read from information_schema (dynastyff tables only). */
export interface TargetColumn {
  name: string;
  dataType: string;
  nullable: boolean;
  identity: boolean;
  hasDefault: boolean;
  generated: boolean;
}

export interface TargetTable {
  name: string;
  columns: TargetColumn[];
  primaryKey: string[];
}

export interface SourceTable {
  name: string;
  columns: string[];
}

export interface AccountKey {
  table: string;
  column: string;
}

export interface PlanInput {
  source: SourceTable[];
  target: TargetTable[];
  /** Table-level foreign keys (child, parent) inside dynastyff. Parents load first. */
  fkEdges: FkEdge[];
  /** Columns referencing auth.users(id). */
  accountKeys: AccountKey[];
}

export interface PlannedColumn {
  name: string;
  kind: PgKind;
  dataType: string;
  /** Source column the value comes from. `rowid` for transaction_players.seq (the SQLite rowid). */
  from: "column" | "rowid";
}

export interface TablePlan {
  table: string;
  columns: PlannedColumn[];
  /** Columns used to find a row again for verification: the primary key, or every planned column. */
  matchColumns: string[];
  /** Account-key columns of this table that are present in the plan. */
  accountKeys: string[];
  /** Target columns left to their defaults (not in the source). Reported by name. */
  defaulted: string[];
}

export interface LoadPlan {
  /** Tables present in the source, parents before children. */
  tables: TablePlan[];
  /** Target tables the source lacks. They stay empty. */
  absent: string[];
  /** Human-readable problems, naming tables and columns only. Empty means the plan is loadable. */
  problems: string[];
}

/** The target column that takes the SQLite rowid when the source does not carry it. */
export const ROWID_TARGET_COLUMN = "seq";

/** Maps a information_schema data type to the value kind the converter handles. Undefined = unsupported. */
export function pgKind(dataType: string): PgKind | undefined {
  switch (dataType) {
    case "bigint":
    case "integer":
    case "smallint":
      return "int";
    case "double precision":
    case "real":
    case "numeric":
      return "float";
    case "text":
    case "character varying":
    case "character":
      return "text";
    case "uuid":
      return "uuid";
    case "jsonb":
    case "json":
      return "json";
    case "bytea":
      return "bytea";
    default:
      return undefined;
  }
}

function isRequired(c: TargetColumn): boolean {
  return !c.nullable && !c.hasDefault && !c.identity && !c.generated;
}

/**
 * Plans every source table against the target: which target columns are filled and from where, which source columns
 * the target cannot take, which required target columns the source lacks, and the FK load order.
 */
export function buildLoadPlan(input: PlanInput): LoadPlan {
  const problems: string[] = [];
  const targetByName = new Map(input.target.map((t) => [t.name, t]));
  const sourceNames = new Set(input.source.map((s) => s.name));

  for (const s of input.source) {
    if (!targetByName.has(s.name)) problems.push(`source table ${s.name} has no dynastyff table`);
  }

  const plans = new Map<string, TablePlan>();
  for (const s of input.source) {
    const t = targetByName.get(s.name);
    if (!t) continue;
    const sourceSet = new Set(s.columns);
    const writable = t.columns.filter((c) => !c.generated);
    const writableNames = new Set(writable.map((c) => c.name));

    const unknown = s.columns.filter((c) => !writableNames.has(c));
    if (unknown.length > 0) problems.push(`${s.name}: source columns the target lacks: ${unknown.join(", ")}`);

    const columns: PlannedColumn[] = [];
    const defaulted: string[] = [];
    const missingRequired: string[] = [];
    for (const c of writable) {
      const kind = pgKind(c.dataType);
      if (sourceSet.has(c.name) || c.name === ROWID_TARGET_COLUMN) {
        if (!kind) {
          problems.push(`${s.name}.${c.name}: unsupported target type ${c.dataType}`);
          continue;
        }
        columns.push({
          name: c.name,
          kind,
          dataType: c.dataType,
          from: sourceSet.has(c.name) ? "column" : "rowid",
        });
      } else if (isRequired(c)) {
        missingRequired.push(c.name);
      } else {
        defaulted.push(c.name);
      }
    }
    if (missingRequired.length > 0) {
      problems.push(`${s.name}: NOT NULL target columns without defaults that the source lacks: ${missingRequired.join(", ")}`);
    }

    const names = columns.map((c) => c.name);
    const matchColumns = t.primaryKey.length > 0 && t.primaryKey.every((k) => names.includes(k)) ? t.primaryKey : names;
    const accountKeys = input.accountKeys
      .filter((k) => k.table === s.name && names.includes(k.column))
      .map((k) => k.column);
    plans.set(s.name, { table: s.name, columns, matchColumns, accountKeys, defaulted });
  }

  const order = fkOrder(
    input.target.map((t) => t.name),
    input.fkEdges,
  );
  const tables = order.filter((name) => plans.has(name)).map((name) => plans.get(name) as TablePlan);
  const absent = input.target
    .map((t) => t.name)
    .filter((name) => !sourceNames.has(name))
    .sort();

  return { tables, absent, problems };
}

// ---------------------------------------------------------------------------
// Value conversion (SQLite value -> postgres.js parameter)

/** True when a parsed JSON value holds a NUL character in a string or a key (jsonb cannot store U+0000). */
function hasNul(value: unknown): boolean {
  if (typeof value === "string") return value.includes("\0");
  if (Array.isArray(value)) return value.some(hasNul);
  if (value && typeof value === "object") {
    return Object.entries(value).some(([k, v]) => k.includes("\0") || hasNul(v));
  }
  return false;
}

/**
 * Converts one SQLite value for a target column of the given kind. Errors never include the value. JSON text must
 * parse, and it is returned as the ORIGINAL text: the loader sends it as text and the server casts it to jsonb (a
 * JS string sent as a jsonb parameter would be stored as a JSON string scalar). Text and JSON holding a NUL fail.
 */
export function convertValue(value: unknown, kind: PgKind, label: string): unknown {
  if (value === null || value === undefined) return null;
  switch (kind) {
    case "int": {
      const n = typeof value === "bigint" ? Number(value) : value;
      if (typeof n !== "number" || !Number.isSafeInteger(n)) throw new Error(`${label}: expected a whole number`);
      return n;
    }
    case "float": {
      const n = typeof value === "bigint" ? Number(value) : value;
      if (typeof n !== "number" || Number.isNaN(n)) throw new Error(`${label}: expected a real number`);
      return n;
    }
    case "text":
    case "uuid":
      if (typeof value !== "string") throw new Error(`${label}: expected text`);
      if (value.includes("\0")) throw new Error(`${label}: contains a NUL character, which Postgres text cannot hold`);
      return value;
    case "json": {
      if (typeof value !== "string") throw new Error(`${label}: expected JSON text`);
      let parsed: unknown;
      try {
        parsed = JSON.parse(value);
      } catch {
        throw new Error(`${label}: value is not valid JSON`);
      }
      if (hasNul(parsed)) throw new Error(`${label}: contains a NUL character (U+0000), which jsonb cannot hold`);
      return value;
    }
    case "bytea":
      if (value instanceof Uint8Array) return Buffer.from(value);
      throw new Error(`${label}: expected binary data`);
  }
}

/** True when the value is JSON text whose top level is an object (null, arrays and scalars are not). */
export function isJsonObjectText(value: unknown): boolean {
  if (typeof value !== "string") return false;
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed);
  } catch {
    return false;
  }
}

/**
 * A $n placeholder for a planned column. JSON columns take a text parameter that the server casts to the column type,
 * so postgres.js never JSON-encodes the value (see convertValue).
 */
export function placeholderFor(index: number, column: { kind: PgKind; dataType: string }): string {
  return column.kind === "json" ? `$${index}::text::${column.dataType}` : `$${index}::${column.dataType}`;
}

/** Text form of one primary-key tuple for the digest. Both sides build it the same way (uuids lowercase). */
export function keyText(values: readonly unknown[], kinds: readonly PgKind[]): string {
  return values.map((v, i) => (kinds[i] === "uuid" ? String(v).toLowerCase() : String(v))).join("|");
}

/** md5 over the sorted key texts, one per line. The database side sorts with COLLATE "C" to match. */
export function digestOf(keys: readonly string[]): string {
  return createHash("md5").update([...keys].sort().join("\n")).digest("hex");
}

/** Rows of `child` whose key (non-NULL columns) has no matching parent key. NULL keys are not checked (MATCH SIMPLE). */
export function orphanCount(
  childRows: readonly Record<string, unknown>[],
  childCols: readonly string[],
  parentRows: readonly Record<string, unknown>[],
  parentCols: readonly string[],
): number {
  const parentKeys = new Set(parentRows.map((r) => JSON.stringify(parentCols.map((c) => r[c]))));
  let orphans = 0;
  for (const row of childRows) {
    const key = childCols.map((c) => row[c]);
    if (key.some((v) => v === null || v === undefined)) continue;
    if (!parentKeys.has(JSON.stringify(key))) orphans += 1;
  }
  return orphans;
}

/** Postgres refuses a libpq sslmode=disable for a prod load: the prod URL must not turn TLS off. */
export function assertTlsAllowed(url: string): void {
  let mode: string | null;
  try {
    mode = new URL(url).searchParams.get("sslmode");
  } catch {
    throw new Error("DYNASTYFF_LOAD_DB_URL is not a valid connection URL");
  }
  if (mode !== null && mode.toLowerCase() === "disable") {
    throw new Error("DYNASTYFF_LOAD_DB_URL sets sslmode=disable; the prod load requires TLS (sslmode must not be disable)");
  }
}

// ---------------------------------------------------------------------------
// Account keys (census)

export type KeyClass = "empty" | "null" | "invalid" | "uuid";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** '' is the legacy AUTH_DISABLED account (dropped), NULL is "no account", anything not a uuid fails the preflight. */
export function classifyAccountKey(value: unknown): KeyClass {
  if (value === null || value === undefined) return "null";
  if (typeof value !== "string") return "invalid";
  if (value === "") return "empty";
  return UUID.test(value) ? "uuid" : "invalid";
}

export interface KeyCensus {
  empty: number;
  null: number;
  invalid: number;
  uuid: number;
}

export function censusOf(values: Iterable<unknown>): KeyCensus {
  const out: KeyCensus = { empty: 0, null: 0, invalid: 0, uuid: 0 };
  for (const v of values) out[classifyAccountKey(v)] += 1;
  return out;
}

/** Problems for one account-key column. `missingAuth` counts uuid values with no auth.users row. */
export function censusProblems(
  label: string,
  census: KeyCensus,
  missingAuth: number,
  nullable: boolean,
): string[] {
  const problems: string[] = [];
  if (census.invalid > 0) problems.push(`${label}: ${census.invalid} value(s) are not uuids`);
  if (missingAuth > 0) problems.push(`${label}: ${missingAuth} row(s) reference no auth.users row on the target`);
  if (census.null > 0 && !nullable) problems.push(`${label}: ${census.null} NULL value(s) in a NOT NULL column`);
  return problems;
}

/**
 * Why a source row is not loaded, or null. Rows whose account key is '' are dropped, and so are the children of a
 * dropped transaction (every table with a transaction_id column hangs off transactions, see the schema map).
 */
export function dropReason(
  row: Record<string, unknown>,
  accountKeys: readonly string[],
  droppedTransactions: ReadonlySet<string>,
): "account-key-empty" | "transaction-dropped" | null {
  if (accountKeys.some((k) => row[k] === "")) return "account-key-empty";
  const tx = row.transaction_id;
  if (typeof tx === "string" && droppedTransactions.has(tx)) return "transaction-dropped";
  return null;
}

// ---------------------------------------------------------------------------
// Verification: seeded sampling and value comparison

/** mulberry32: small seeded PRNG, so a run can be repeated exactly with the same --seed. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Up to `count` distinct indexes in [0, total), sorted. All indexes when total <= count. */
export function sampleIndexes(total: number, count: number, rand: () => number): number[] {
  if (total <= count) return Array.from({ length: total }, (_, i) => i);
  const picked = new Set<number>();
  while (picked.size < count) picked.add(Math.floor(rand() * total));
  return [...picked].sort((x, y) => x - y);
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) out[key] = sortKeys((value as Record<string, unknown>)[key]);
    return out;
  }
  return value;
}

/** JSON with sorted keys, so two documents compare equal when their parsed values are equal. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

/** Normalises a value read back from the target or taken from the source, so the two compare equal when they match. */
export function normaliseValue(value: unknown, kind: PgKind): string | number | null {
  if (value === null || value === undefined) return null;
  switch (kind) {
    case "int":
    case "float": {
      const n = typeof value === "number" ? value : Number(value);
      return n;
    }
    case "uuid":
      return String(value).toLowerCase();
    case "text":
      return String(value);
    case "json":
      // Only the target side reaches here as a parsed object; sameValue handles JSON on its own.
      return canonicalJson(value);
    case "bytea":
      return Buffer.from(value as Uint8Array).toString("hex");
  }
}

/**
 * Equality of a target value (read back by postgres.js) and a source value. JSON: postgres.js parses jsonb into
 * objects, so a STRING coming back from a jsonb column means a JSON string was stored by mistake: not equal. The
 * source side is the original JSON text, parsed here (never the target side).
 */
export function sameValue(target: unknown, source: unknown, kind: PgKind): boolean {
  if (kind === "json") {
    const targetNull = target === null || target === undefined;
    const sourceNull = source === null || source === undefined;
    if (targetNull || sourceNull) return targetNull && sourceNull;
    if (typeof target === "string" || typeof source !== "string") return false;
    return canonicalJson(target) === canonicalJson(JSON.parse(source));
  }
  return normaliseValue(target, kind) === normaliseValue(source, kind);
}

/** Columns (names only) whose values differ between a target row and the source row. Missing rows report every column. */
export function mismatchedColumns(
  target: Record<string, unknown> | undefined,
  source: Record<string, unknown>,
  columns: readonly PlannedColumn[],
): string[] {
  if (!target) return ["(row not found)"];
  return columns.filter((c) => !sameValue(target[c.name], source[c.name], c.kind)).map((c) => c.name);
}

export interface LoadOptions {
  sqlite: string;
  target: "local" | "prod";
  dryRun: boolean;
  /** Load and verify inside the transaction, then roll back (nothing is committed). */
  rehearse: boolean;
  /** Accept a SQLite copy with a non-empty sibling -wal file. */
  allowWal: boolean;
  allowAny: boolean;
  seed: number;
}

/** Problems for NOT NULL columns (non-key, non-account-key) that hold NULL in the rows to load. Names and counts only. */
export function notNullProblems(
  table: string,
  rows: readonly Record<string, unknown>[],
  columns: readonly { name: string; nullable: boolean }[],
): string[] {
  const problems: string[] = [];
  for (const c of columns) {
    const nulls = rows.filter((r) => r[c.name] === null || r[c.name] === undefined).length;
    if (nulls > 0) problems.push(`${table}.${c.name}: ${nulls} NULL value(s) in a NOT NULL column`);
  }
  return problems;
}

export const DEFAULT_SEED = 20261202;

/** Parses the loader's command line. Pure apart from resolving the --sqlite path. Throws a message that names flags only. */
export function parseLoadArgs(argv: readonly string[]): LoadOptions {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      sqlite: { type: "string" },
      target: { type: "string" },
      "dry-run": { type: "boolean" },
      rehearse: { type: "boolean" },
      "allow-wal": { type: "boolean" },
      "allow-any-dump-dir": { type: "boolean" },
      seed: { type: "string" },
    },
    strict: true,
  });
  if (!values.sqlite) throw new Error("--sqlite <path to a copy of app.db> is required");
  if (values.target !== "local" && values.target !== "prod") throw new Error("--target must be local or prod");
  const seed = values.seed === undefined ? DEFAULT_SEED : Number(values.seed);
  if (!Number.isSafeInteger(seed) || seed < 0) throw new Error("--seed must be a non-negative whole number");
  const allowAny = Boolean(values["allow-any-dump-dir"]);
  if (allowAny && values.target !== "local") throw new Error("--allow-any-dump-dir is only valid with --target local");
  const dryRun = Boolean(values["dry-run"]);
  const rehearse = Boolean(values.rehearse);
  if (dryRun && rehearse) throw new Error("--dry-run and --rehearse are mutually exclusive");
  return {
    sqlite: path.resolve(values.sqlite),
    target: values.target,
    dryRun,
    rehearse,
    allowWal: Boolean(values["allow-wal"]),
    allowAny,
    seed,
  };
}
