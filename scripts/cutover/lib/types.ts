export type Row = Record<string, unknown>;

/** Runs one SQL text (may hold several statements) and returns the rows of the result. */
export type Runner = (sql: string) => Promise<Row[]>;

export function num(value: unknown): number {
  const n = typeof value === "string" ? Number(value) : value;
  if (typeof n !== "number" || !Number.isFinite(n)) throw new Error("expected a numeric result");
  return n;
}

export function str(value: unknown): string {
  if (typeof value !== "string") throw new Error("expected a text result");
  return value;
}
