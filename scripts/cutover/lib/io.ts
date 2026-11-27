import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { clip, redact } from "./redact";

export function writeJson(file: string, data: unknown): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(data));
}

export function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(file, "utf8")) as T;
}

export function writeTable(dumpDir: string, table: string, rows: unknown[]): void {
  writeJson(path.join(dumpDir, "tables", `${table}.json`), rows);
}

export interface Manifest {
  source: string;
  ref: string;
  exportedAt: string;
  counts: Record<string, number>;
  sequences?: number;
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

/** Prints an error without its details: the message is redacted and shortened. */
export function reportError(err: unknown, secrets: ReadonlyArray<string | undefined> = []): void {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`error: ${clip(redact(message, secrets), 600)}`);
}
