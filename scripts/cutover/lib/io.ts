import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DbError, writeRawError } from "./errors";
import { clip, redact } from "./redact";

let errorDir = path.join(".secrets", "dumps");

/** Directory for last-error.txt: the dump directory of the command that is running. */
export function setErrorDir(dir: string): void {
  errorDir = dir;
}

export function writeJson(file: string, data: unknown): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(data));
}

/** Reads a JSON file. A parse error names the file only, never the content around the error. */
export function readJson<T>(file: string): T {
  const name = path.basename(file);
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    throw new Error(`cannot read ${name}`);
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`${name} is not valid JSON`);
  }
}

export function writeTable(dumpDir: string, table: string, rows: unknown[]): void {
  writeJson(path.join(dumpDir, "tables", `${table}.json`), rows);
}

export interface Manifest {
  source: string;
  ref: string;
  exportedAt: string;
  counts: Record<string, number>;
  /** Per public table, the exported columns and their types (todaily only). The import compares these with the target. */
  columnTypes?: Record<string, { name: string; type: string }[]>;
}

/** True when some segment of the resolved path is exactly `.secrets` (so dumps and secrets stay under that folder). */
export function isSecretsPath(dir: string): boolean {
  return path.resolve(dir).split(/[\\/]+/).includes(".secrets");
}

/**
 * Refuses a dump directory outside a `.secrets` folder. The only override is --local with --allow-any-dump-dir (tests
 * against the local stack, never a hosted target). The override is refused without --local.
 */
export function assertDumpDir(dir: string, opts: { local: boolean; allowAny: boolean }): void {
  if (opts.allowAny && !opts.local) throw new Error("--allow-any-dump-dir is only valid with --local");
  if (isSecretsPath(dir) || (opts.local && opts.allowAny)) return;
  throw new Error("dump directories must be under a .secrets folder (use --allow-any-dump-dir only with --local, for tests)");
}

/** Prints a plain text table to stdout. Callers pass counts and names only. */
export function printTable(headers: string[], rows: (string | number)[][]): void {
  const cells = [headers.map(String), ...rows.map((r) => r.map(String))];
  const widths = headers.map((_, i) => Math.max(...cells.map((r) => (r[i] ?? "").length)));
  const line = (r: string[]) => r.map((c, i) => c.padEnd(widths[i] ?? 0)).join("  ");
  console.log(line(cells[0] ?? []));
  console.log(widths.map((w) => "-".repeat(w)).join("  "));
  for (const r of cells.slice(1)) console.log(line(r));
}

/**
 * Prints an error without its details. The message is redacted and shortened. A database error's full response is
 * written to <error dir>/last-error.txt (under .secrets), never printed.
 */
export function reportError(err: unknown, secrets: ReadonlyArray<string | undefined> = []): void {
  const message = err instanceof Error ? err.message : String(err);
  let hint = "";
  if (err instanceof DbError) {
    const file = writeRawError(errorDir, err.raw, secrets);
    hint = ` (full response: ${file})`;
  }
  console.error(`error: ${clip(redact(message, secrets), 600)}${hint}`);
}
