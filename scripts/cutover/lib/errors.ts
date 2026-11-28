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
// Case-insensitive. DETAIL, CONTEXT, HINT, QUERY and LINE count only when they start a field (a colon or a line number).
const CUT = /\b(?:detail|context|hint|query|line)\b\s*(?::|\d)|failing row contains|[\r\n]/i;

// A quoted name after one of these words is an identifier (column, relation, constraint), not data. It stays readable.
const IDENT_CONTEXT = /\b(?:column|relation|table|constraint|index|sequence|schema|type|function|view|role|database)\s+$/i;
const QUOTED = /"((?:[^"]|"")*)"/g;

/** Replaces every double-quoted literal with "[value]", except a quoted identifier named after a keyword in IDENT_CONTEXT. */
export function blankLiterals(text: string): string {
  return text.replace(QUOTED, (match: string, _inner: string, offset: number, whole: string) =>
    IDENT_CONTEXT.test(whole.slice(0, offset)) ? match : '"[value]"',
  );
}

/**
 * The first line of the `ERROR:` message (or of the whole text when there is no ERROR: prefix), cut before any
 * DETAIL, CONTEXT, LINE, HINT, QUERY or "Failing row contains". Literal `\n` escapes become newlines before the cut.
 * Secrets and personal-looking strings are redacted before the cut. The trailing "(SQLSTATE nnnnn)" is removed (it is
 * reported separately). Double-quoted values left in the line are blanked to "[value]".
 */
export function firstErrorLine(text: string, secrets: ReadonlyArray<string | undefined> = []): string {
  const redacted = redact(text.replace(/\\n/g, "\n"), secrets);
  const prefix = /ERROR:\s*/.exec(redacted);
  const body = prefix ? redacted.slice(prefix.index + prefix[0].length) : redacted;
  const cut = CUT.exec(body);
  const line = cut ? body.slice(0, cut.index) : body;
  return blankLiterals(line.replace(/\s*\(SQLSTATE [0-9A-Z]{5}\)\s*$/, "").trim());
}

export function sqlstateOf(text: string): string | undefined {
  return /SQLSTATE[ :]?([0-9A-Z]{5})/.exec(text)?.[1];
}

/**
 * The human message of a Management API body. The API uses `message`, `error` or `formattedError`, and any of them may
 * be an object with its own `message`. A body that is not JSON is the text itself.
 */
export function messageField(body: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return body;
  }
  if (!parsed || typeof parsed !== "object") return body;
  const fields = parsed as Record<string, unknown>;
  for (const key of ["message", "error", "formattedError"]) {
    const value = fields[key];
    if (typeof value === "string") return value;
    if (value && typeof value === "object" && typeof (value as { message?: unknown }).message === "string") {
      return (value as { message: string }).message;
    }
  }
  return body;
}

/** Message for a failed Management API call: the HTTP status, the SQLSTATE if any, and the first error line. */
export function apiErrorMessage(status: number, body: string, token?: string): string {
  const text = messageField(body);
  const state = sqlstateOf(text) ?? sqlstateOf(body);
  const line = firstErrorLine(text, [token]);
  const head = `Management API request failed with HTTP ${status}`;
  return clip(`${head}${state ? `, SQLSTATE ${state}` : ""}${line ? `: ${line}` : ""}`, 300);
}

/** Converts a postgres.js (or any driver) error into a DbError with a safe message and the raw fields for the file. */
export function dbErrorFrom(
  err: unknown,
  secrets: ReadonlyArray<string | undefined> = [],
  label = "local database error",
): DbError {
  if (err instanceof DbError) return err;
  const e = (err ?? {}) as { message?: unknown; code?: unknown; detail?: unknown; hint?: unknown; where?: unknown };
  const message = typeof e.message === "string" ? e.message : String(err);
  const code = typeof e.code === "string" && /^[0-9A-Z]{5}$/.test(e.code) ? e.code : sqlstateOf(message);
  const line = firstErrorLine(message, secrets);
  const safe = clip(`${label}${code ? `, SQLSTATE ${code}` : ""}${line ? `: ${line}` : ""}`, 300);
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
