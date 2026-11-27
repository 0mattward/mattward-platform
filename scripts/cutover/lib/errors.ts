import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { clip, redact } from "./redact";

/** A database error whose message is already safe to print. The full response stays in `raw` (written to a file only). */
export class DbError extends Error {
  readonly raw: string;

  constructor(safe: string, raw: string) {
    super(safe);
    this.name = "DbError";
    this.raw = raw;
  }
}

// Everything from these markers on is row data or a hint. Only the first line of the ERROR message is printed.
const CUT = /\b(DETAIL|CONTEXT|LINE|HINT|QUERY)\b|Failing row contains|[\r\n]/;

/**
 * The first line of the `ERROR:` message (or of the whole text when there is no ERROR: prefix), cut before any
 * DETAIL, CONTEXT, LINE, HINT or "Failing row contains". Secrets and personal-looking strings are redacted before
 * the cut, and the trailing "(SQLSTATE nnnnn)" is removed (it is reported separately).
 */
export function firstErrorLine(text: string, secrets: ReadonlyArray<string | undefined> = []): string {
  const redacted = redact(text, secrets);
  const prefix = /ERROR:\s*/.exec(redacted);
  const body = prefix ? redacted.slice(prefix.index + prefix[0].length) : redacted;
  const cut = CUT.exec(body);
  const line = cut ? body.slice(0, cut.index) : body;
  return line.replace(/\s*\(SQLSTATE [0-9A-Z]{5}\)\s*$/, "").trim();
}

export function sqlstateOf(text: string): string | undefined {
  return /SQLSTATE[ :]?([0-9A-Z]{5})/.exec(text)?.[1];
}

/** Message for a failed Management API call: the HTTP status, the SQLSTATE if any, and the first error line. */
export function apiErrorMessage(status: number, body: string, token?: string): string {
  let text = body;
  try {
    const parsed: unknown = JSON.parse(body);
    if (parsed && typeof parsed === "object" && typeof (parsed as { message?: unknown }).message === "string") {
      text = (parsed as { message: string }).message;
    }
  } catch {
    // Not JSON: the body is the text.
  }
  const state = sqlstateOf(text);
  const line = firstErrorLine(text, [token]);
  const head = `Management API request failed with HTTP ${status}`;
  return clip(`${head}${state ? `, SQLSTATE ${state}` : ""}${line ? `: ${line}` : ""}`, 300);
}

/** Converts a postgres.js (or any driver) error into a DbError with a safe message and the raw fields for the file. */
export function dbErrorFrom(err: unknown, secrets: ReadonlyArray<string | undefined> = []): DbError {
  if (err instanceof DbError) return err;
  const e = (err ?? {}) as { message?: unknown; code?: unknown; detail?: unknown; hint?: unknown; where?: unknown };
  const message = typeof e.message === "string" ? e.message : String(err);
  const code = typeof e.code === "string" && /^[0-9A-Z]{5}$/.test(e.code) ? e.code : sqlstateOf(message);
  const line = firstErrorLine(message, secrets);
  const safe = clip(`local database error${code ? `, SQLSTATE ${code}` : ""}${line ? `: ${line}` : ""}`, 300);
  const raw = JSON.stringify({ message, code: e.code, detail: e.detail, hint: e.hint, where: e.where });
  return new DbError(safe, raw);
}

/** Writes the full raw response to `<dir>/last-error.txt`. Only the token is removed; the file stays under .secrets. */
export function writeRawError(dir: string, raw: string, secrets: ReadonlyArray<string | undefined> = []): string {
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "last-error.txt");
  let out = raw;
  for (const secret of secrets) if (secret && secret.length >= 8) out = out.split(secret).join("[redacted]");
  writeFileSync(file, out);
  return file;
}
