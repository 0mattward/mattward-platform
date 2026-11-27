import { randomBytes } from "node:crypto";

// Pure SQL text and load planning. No I/O here, so the unit tests cover it.

export function quoteIdent(name: string): string {
  if (name.length === 0 || name.includes("\0")) throw new Error("invalid identifier");
  return `"${name.replace(/"/g, '""')}"`;
}

export function qualified(schema: string, table: string): string {
  return `${quoteIdent(schema)}.${quoteIdent(table)}`;
}

export function quoteLiteral(text: string): string {
  return `'${text.replace(/'/g, "''")}'`;
}

function randomHex(): string {
  return randomBytes(6).toString("hex");
}

/**
 * A dollar-quote tag that does not occur in the payload. The check is stricter than needed: any `$tag` in the
 * payload is rejected, which also rules out a payload ending in a prefix of the closing delimiter.
 */
export function pickDollarTag(payload: string, random: () => string = randomHex): string {
  for (let i = 0; i < 1000; i++) {
    const tag = `j${random()}`;
    if (!payload.includes(`$${tag}`)) return tag;
  }
  throw new Error("could not pick a dollar-quote tag");
}

export function dollarQuote(payload: string, random?: () => string): string {
  const tag = pickDollarTag(payload, random);
  return `$${tag}$${payload}$${tag}$`;
}

/** A JSON array as a SQL literal of type jsonb. */
export function jsonbLiteral(rows: readonly unknown[], random?: () => string): string {
  return `${dollarQuote(JSON.stringify(rows), random)}::jsonb`;
}

export interface FkEdge {
  child: string;
  parent: string;
}

/** Table names ordered so that every parent comes before its children. Self references and foreign tables are ignored. */
export function fkOrder(tables: readonly string[], edges: readonly FkEdge[]): string[] {
  const known = new Set(tables);
  const deps = new Map<string, Set<string>>();
  for (const table of known) deps.set(table, new Set());
  for (const edge of edges) {
    if (edge.child === edge.parent || !known.has(edge.child) || !known.has(edge.parent)) continue;
    deps.get(edge.child)?.add(edge.parent);
  }
  const done = new Set<string>();
  const order: string[] = [];
  while (done.size < known.size) {
    const ready = [...deps.keys()]
      .filter((t) => !done.has(t) && [...(deps.get(t) ?? [])].every((p) => done.has(p)))
      .sort();
    if (ready.length === 0) {
      const remaining = [...known].filter((t) => !done.has(t)).sort();
      throw new Error(`foreign key cycle among tables: ${remaining.join(", ")}`);
    }
    for (const table of ready) {
      done.add(table);
      order.push(table);
    }
  }
  return order;
}

export interface TargetColumn {
  name: string;
  generated: boolean;
  /** NOT NULL, no default, not generated: an insert that omits it fails. */
  required?: boolean;
}

export interface ColumnPlan {
  /** Columns to insert, in target order. */
  columns: string[];
  /** Keys in the source rows that the target cannot take (unknown or generated). Reported by name. */
  dropped: string[];
  /** Writable target columns the source does not carry. They take their defaults. Reported by name. */
  missing: string[];
  /** The subset of `missing` that would make the insert fail (required columns). */
  blocking: string[];
}

/** Intersects the source keys with the writable target columns. Generated columns are never inserted. */
export function planColumns(
  target: readonly TargetColumn[],
  sourceKeys: ReadonlySet<string>,
  forced: readonly string[] = [],
): ColumnPlan {
  const writable = target.filter((c) => !c.generated);
  const writableNames = writable.map((c) => c.name);
  const writableSet = new Set(writableNames);
  const requiredSet = new Set(writable.filter((c) => c.required).map((c) => c.name));
  const forcedSet = new Set(forced);
  const columns = writableNames.filter((n) => sourceKeys.has(n) || forcedSet.has(n));
  const dropped = [...sourceKeys].filter((k) => !writableSet.has(k)).sort();
  const missing = writableNames.filter((n) => !sourceKeys.has(n) && !forcedSet.has(n)).sort();
  const blocking = missing.filter((n) => requiredSet.has(n));
  return { columns, dropped, missing, blocking };
}

/**
 * Failures of one table's plan, as text naming columns only. `allowedDropped` lists source keys that may be absent
 * from the target (the auth exceptions). `sourceEmpty` is true for a table with no rows in the dump: it is skipped at
 * load time, so its NOT NULL columns do not matter (dropped keys still do). An empty result means the table may load.
 */
export function schemaProblems(
  label: string,
  plan: ColumnPlan,
  allowedDropped: readonly string[] = [],
  sourceEmpty = false,
): string[] {
  const problems: string[] = [];
  const unexpected = plan.dropped.filter((k) => !allowedDropped.includes(k));
  if (unexpected.length > 0) problems.push(`${label}: source columns the target lacks: ${unexpected.join(", ")}`);
  if (plan.blocking.length > 0 && !sourceEmpty) {
    problems.push(`${label}: target NOT NULL columns without defaults that the source lacks: ${plan.blocking.join(", ")}`);
  }
  return problems;
}

export interface ColumnType {
  name: string;
  type: string;
}

/**
 * Columns whose type differs between the dump (recorded at export) and the target. Only columns present on both sides
 * are compared. Equal types pass (text to text, numeric to numeric, and so on); anything else fails, naming the column
 * and both types. Empty means the types agree.
 */
export function typeProblems(label: string, source: readonly ColumnType[], target: ReadonlyMap<string, string>): string[] {
  const differ = source
    .filter((c) => target.has(c.name) && target.get(c.name) !== c.type)
    .map((c) => `${c.name} (source ${c.type}, target ${target.get(c.name)})`);
  return differ.length > 0 ? [`${label}: column types differ: ${differ.join("; ")}`] : [];
}

/** Union of the keys across all rows of a dump table. */
export function keyUnion(rows: readonly Record<string, unknown>[]): Set<string> {
  const keys = new Set<string>();
  for (const row of rows) for (const key of Object.keys(row)) keys.add(key);
  return keys;
}

export const DEFAULT_MAX_SINGLE_TX_BYTES = 8 * 1024 * 1024;

/** MAX_SINGLE_TX_BYTES from the environment, or the default. Rejects anything that is not a positive whole number. */
export function maxSingleTxBytes(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === "") return DEFAULT_MAX_SINGLE_TX_BYTES;
  const text = raw.trim();
  if (!/^\d+$/.test(text) || Number(text) <= 0) {
    throw new Error("MAX_SINGLE_TX_BYTES must be a positive whole number of bytes");
  }
  return Number(text);
}

export interface InsertColumn {
  name: string;
  expr: string;
}

export function plainColumns(names: readonly string[]): InsertColumn[] {
  return names.map((name) => ({ name, expr: `r.${quoteIdent(name)}` }));
}

/**
 * One insert statement (no transaction keywords). The rows come from jsonb_populate_recordset of the target row type,
 * so Postgres casts each JSON value to its column type (numeric columns arrive as text, see exportSelectList).
 */
export function insertStatement(schema: string, table: string, columns: readonly InsertColumn[], literal: string): string {
  if (columns.length === 0) throw new Error(`no insertable columns for ${schema}.${table}`);
  const target = qualified(schema, table);
  return [
    `insert into ${target} (${columns.map((c) => quoteIdent(c.name)).join(", ")}) overriding system value`,
    `select ${columns.map((c) => c.expr).join(", ")} from jsonb_populate_recordset(null::${target}, ${literal}) as r;`,
  ].join("\n");
}

/**
 * The whole load as ONE transaction: replica mode (user triggers and FK checks skipped, so exported values such as
 * joined_on survive), then the statements in order (optional truncates, then the inserts). Any failure rolls it all back.
 */
export function buildLoadScript(statements: readonly string[]): string {
  if (statements.length === 0) throw new Error("nothing to load");
  return ["begin;", "set local session_replication_role = replica;", ...statements, "commit;"].join("\n");
}

/** Columns that GoTrue forbids as NULL (or that the export must not carry). Forced to a fixed value. */
export const AUTH_USER_FORCED: Readonly<Record<string, string>> = {
  instance_id: "'00000000-0000-0000-0000-000000000000'::uuid",
  encrypted_password: "''",
};

/** Columns coalesced to a default when the source value is NULL. The eight token columns must be '' (auth-copy.md Q1). */
export const AUTH_USER_COALESCE: Readonly<Record<string, string>> = {
  aud: "'authenticated'",
  role: "'authenticated'",
  confirmation_token: "''",
  recovery_token: "''",
  email_change_token_new: "''",
  email_change: "''",
  email_change_token_current: "''",
  reauthentication_token: "''",
  phone_change: "''",
  phone_change_token: "''",
  raw_app_meta_data: `'{"provider":"email","providers":["email"]}'::jsonb`,
  raw_user_meta_data: "'{}'::jsonb",
  email_change_confirm_status: "0",
  is_sso_user: "false",
  is_anonymous: "false",
};

/** Source keys that may be absent from the target on purpose: generated columns that GoTrue derives. Nothing else. */
export const AUTH_ALLOWED_DROPPED: Readonly<Record<"users" | "identities", readonly string[]>> = {
  users: ["confirmed_at"],
  identities: ["email"],
};

export function authUserColumns(
  target: readonly TargetColumn[],
  sourceKeys: ReadonlySet<string>,
): { plan: ColumnPlan; columns: InsertColumn[] } {
  const forced = [...Object.keys(AUTH_USER_FORCED), ...Object.keys(AUTH_USER_COALESCE)];
  const plan = planColumns(target, sourceKeys, forced);
  const columns = plan.columns.map((name): InsertColumn => {
    const forcedExpr = AUTH_USER_FORCED[name];
    if (forcedExpr !== undefined) return { name, expr: forcedExpr };
    const fallback = AUTH_USER_COALESCE[name];
    if (fallback !== undefined) return { name, expr: `coalesce(r.${quoteIdent(name)}, ${fallback})` };
    return { name, expr: `r.${quoteIdent(name)}` };
  });
  return { plan, columns };
}

/** Truncate statements (no transaction keywords) for a forced local reload. */
export function truncateStatements(authTables: readonly string[], todailyTables: readonly string[]): string[] {
  const out: string[] = [];
  if (authTables.length > 0) {
    out.push(`truncate table ${authTables.map((t) => qualified("auth", t)).join(", ")} cascade;`);
  }
  if (todailyTables.length > 0) {
    out.push(`truncate table ${todailyTables.map((t) => qualified("todaily", t)).join(", ")} restart identity cascade;`);
  }
  return out;
}

export function countSql(schema: string, table: string): string {
  return `select count(*)::int as n from ${qualified(schema, table)}`;
}

const NUMERIC_TYPES = new Set(["numeric", "decimal"]);

/**
 * The select list for an export: numeric columns as text, so no digit is lost in JSON (JavaScript doubles). Every other
 * column is taken as it is. Postgres casts the text back to numeric on import.
 */
export function exportSelectList(columns: readonly { name: string; type: string }[]): string {
  if (columns.length === 0) throw new Error("no columns to export");
  return columns
    .map((c) => {
      const q = quoteIdent(c.name);
      return NUMERIC_TYPES.has(c.type) ? `${q}::text as ${q}` : q;
    })
    .join(", ");
}

/** One page of a table as a JSON array. Ordering is by primary key so pages never overlap. */
export function pageSql(
  schema: string,
  table: string,
  selectList: string,
  orderBy: string,
  limit: number,
  offset: number,
): string {
  return [
    "select coalesce(jsonb_agg(to_jsonb(s)), '[]'::jsonb) as j from (",
    `select ${selectList} from ${qualified(schema, table)} order by ${orderBy} limit ${limit} offset ${offset}`,
    ") s",
  ].join(" ");
}

export interface FkDetail {
  childSchema: string;
  childTable: string;
  childCols: string[];
  parentSchema: string;
  parentTable: string;
  parentCols: string[];
}

/** Rows whose foreign key points nowhere. Rows with a NULL in the key are not orphans (MATCH SIMPLE). */
export function orphanSql(fk: FkDetail): string {
  if (fk.childCols.length === 0 || fk.childCols.length !== fk.parentCols.length) {
    throw new Error(`malformed foreign key on ${fk.childTable}`);
  }
  const notNull = fk.childCols.map((c) => `c.${quoteIdent(c)} is not null`).join(" and ");
  const match = fk.childCols
    .map((c, i) => `p.${quoteIdent(fk.parentCols[i] ?? "")} = c.${quoteIdent(c)}`)
    .join(" and ");
  return [
    `select count(*)::int as n from ${qualified(fk.childSchema, fk.childTable)} c`,
    `where ${notNull}`,
    `and not exists (select 1 from ${qualified(fk.parentSchema, fk.parentTable)} p where ${match})`,
  ].join(" ");
}

// Catalog queries. Each returns plain text and numeric columns so Management API and postgres.js agree on shapes.

export const AUTH_TRIGGERS_SQL = `
select count(*)::int as n, coalesce(string_agg(t.tgname::text, ', '), '') as names
from pg_trigger t
join pg_class c on c.oid = t.tgrelid
join pg_namespace ns on ns.oid = c.relnamespace
where not t.tgisinternal and ns.nspname = 'auth' and c.relname in ('users', 'identities')`;

export const AUTH_USERS_SQL = `
select coalesce(jsonb_agg(to_jsonb(u) order by u.created_at, u.id), '[]'::jsonb) as j from auth.users u`;

export const AUTH_IDENTITIES_SQL = `
select coalesce(jsonb_agg(to_jsonb(i) order by i.created_at, i.id), '[]'::jsonb) as j from auth.identities i`;

export const PUBLIC_TABLES_SQL = `
select table_name::text as table_name from information_schema.tables
where table_schema = 'public' and table_type = 'BASE TABLE' order by table_name`;

/** A column's type as text: data_type, or the udt name for enums and arrays (data_type alone says USER-DEFINED or ARRAY). */
const COLUMN_TYPE_SQL = "(case when data_type in ('USER-DEFINED', 'ARRAY') then udt_name else data_type end)::text";

export const PUBLIC_COLUMNS_SQL = `
select table_name::text as table_name, column_name::text as column_name, ${COLUMN_TYPE_SQL} as data_type
from information_schema.columns
where table_schema = 'public' order by table_name, ordinal_position`;

export const PUBLIC_PRIMARY_KEYS_SQL = `
select kcu.table_name::text as table_name, kcu.column_name::text as column_name
from information_schema.table_constraints tc
join information_schema.key_column_usage kcu
  on kcu.constraint_schema = tc.constraint_schema
 and kcu.constraint_name = tc.constraint_name
 and kcu.table_name = tc.table_name
where tc.constraint_type = 'PRIMARY KEY' and tc.table_schema = 'public'
order by kcu.table_name, kcu.ordinal_position`;

export const TARGET_COLUMNS_SQL = `
select table_schema::text as table_schema, table_name::text as table_name,
       column_name::text as column_name, is_generated::text as is_generated,
       is_identity::text as is_identity, is_nullable::text as is_nullable,
       (column_default is not null)::text as has_default, ${COLUMN_TYPE_SQL} as data_type
from information_schema.columns
where table_schema = 'todaily' or (table_schema = 'auth' and table_name in ('users', 'identities'))
order by table_schema, table_name, ordinal_position`;

export const TARGET_TABLES_SQL = `
select table_name::text as table_name from information_schema.tables
where table_schema = 'todaily' and table_type = 'BASE TABLE' order by table_name`;

export const TODAILY_FK_EDGES_SQL = `
select c.relname::text as child, p.relname::text as parent
from pg_constraint k
join pg_class c on c.oid = k.conrelid
join pg_namespace cn on cn.oid = c.relnamespace
join pg_class p on p.oid = k.confrelid
join pg_namespace pn on pn.oid = p.relnamespace
where k.contype = 'f' and cn.nspname = 'todaily' and pn.nspname = 'todaily'`;

export const FK_DETAIL_SQL = `
select cn.nspname::text as child_schema, c.relname::text as child_table,
       pn.nspname::text as parent_schema, p.relname::text as parent_table,
       k.conname::text as name,
       array(select a.attname::text from unnest(k.conkey) with ordinality as u(n, ord)
             join pg_attribute a on a.attrelid = k.conrelid and a.attnum = u.n order by u.ord) as child_cols,
       array(select a.attname::text from unnest(k.confkey) with ordinality as u(n, ord)
             join pg_attribute a on a.attrelid = k.confrelid and a.attnum = u.n order by u.ord) as parent_cols
from pg_constraint k
join pg_class c on c.oid = k.conrelid
join pg_namespace cn on cn.oid = c.relnamespace
join pg_class p on p.oid = k.confrelid
join pg_namespace pn on pn.oid = p.relnamespace
where k.contype = 'f' and cn.nspname in ('todaily', 'auth') and pn.nspname in ('todaily', 'auth')
order by cn.nspname, c.relname, k.conname`;

/** Serial and identity columns. The import does not reset sequences, so any row here stops the import. */
export const IDENTITY_COLUMNS_SQL = `
select table_name::text as table_name, column_name::text as column_name
from information_schema.columns
where table_schema = 'todaily' and (is_identity = 'YES' or column_default like 'nextval(%')
order by table_name, column_name`;
