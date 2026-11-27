import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { apiErrorMessage, dbErrorFrom, DbError, firstErrorLine, writeRawError } from "./lib/errors";
import { isSecretsPath, assertDumpDir } from "./lib/io";
import { clip, redact } from "./lib/redact";

// A realistic Management API body for a unique violation on a profile row: DETAIL carries a phone, a name and an email.
const DETAIL_LINE =
  "DETAIL: Failing row contains (3f0c1d2e-9a7b-4c1d-8e2f-112233445566, Jane Doe, +44 7700 900123, jane.doe@example.com, 2026-03-01).";
const REALISTIC_BODY = JSON.stringify({
  message:
    'ERROR: duplicate key value violates unique constraint "profiles_pkey" (SQLSTATE 23505)\n' +
    `${DETAIL_LINE}\nCONTEXT: COPY profiles, line 42\nHINT: Check the row.`,
});
const PERSONAL = ["Jane", "Doe", "900123", "7700", "jane.doe", "example.com", "3f0c1d2e", "@", "DETAIL", "CONTEXT", "HINT"];

describe("redact", () => {
  it("replaces email-looking strings", () => {
    const out = redact('duplicate key (email)=("jane.doe@example.com") already exists');
    expect(out).not.toContain("@");
    expect(out).toContain("[email]");
  });

  it("replaces phone-like numbers", () => {
    const out = redact("contact +44 7700 900123 or 020-7946-0000");
    expect(out).not.toMatch(/\d{4}/);
    expect(out).toContain("[number]");
  });

  it("replaces supplied secret values", () => {
    const token = "sbp_0123456789abcdef0123456789abcdef";
    expect(redact(`auth failed for ${token}`, [token])).not.toContain(token);
  });

  it("replaces bearer tokens and Supabase access tokens even when not supplied", () => {
    const out = redact("Authorization: Bearer abc.def.ghi and token sbp_ZZZZZZZZZZ");
    expect(out).not.toContain("abc.def.ghi");
    expect(out).not.toContain("sbp_ZZZZZZZZZZ");
  });

  it("leaves ordinary text alone", () => {
    expect(redact('syntax error at or near "select"')).toBe('syntax error at or near "select"');
  });

  it("clips long text", () => {
    expect(clip("a".repeat(400), 300)).toHaveLength(303);
  });
});

describe("error text sanitizer", () => {
  it("prints the HTTP status, SQLSTATE and first ERROR line only, with no row data", () => {
    const message = apiErrorMessage(409, REALISTIC_BODY);
    expect(message).toBe(
      'Management API request failed with HTTP 409, SQLSTATE 23505: duplicate key value violates unique constraint "profiles_pkey"',
    );
    for (const word of PERSONAL) expect(message).not.toContain(word);
  });

  it("handles a body that is not JSON", () => {
    const message = apiErrorMessage(400, `ERROR: invalid input syntax for type uuid: "x"\n${DETAIL_LINE}`);
    expect(message).toContain("HTTP 400");
    expect(message).toContain("invalid input syntax for type uuid");
    for (const word of PERSONAL) expect(message).not.toContain(word);
  });

  it("redacts a secret that appears in the first line", () => {
    const token = "sbp_secrettokenvalue123";
    const body = JSON.stringify({ message: `ERROR: bad token ${token}\nDETAIL: none` });
    const message = apiErrorMessage(400, body, token);
    expect(message).not.toContain(token);
    expect(message).toContain("HTTP 400");
  });

  it("cuts the first line before a LINE marker and drops the SQLSTATE suffix", () => {
    const text = 'ERROR: syntax error at or near "selec" (SQLSTATE 42601)\nLINE 1: selec * from people;';
    expect(firstErrorLine(text)).toBe('syntax error at or near "[value]"');
  });

  it("blanks the value of an invalid uuid input (22P02) and keeps the rest of the line", () => {
    const text = 'ERROR: invalid input syntax for type uuid: "7f9c-not-a-uuid-jane" (SQLSTATE 22P02)\nDETAIL: none';
    const line = firstErrorLine(text);
    expect(line).toBe('invalid input syntax for type uuid: "[value]"');
    expect(line).not.toContain("jane");
  });

  it("blanks the value of an invalid enum input", () => {
    const line = firstErrorLine('ERROR: invalid input value for enum todaily.game_status: "hidden-jane" (SQLSTATE 22P02)');
    expect(line).toBe('invalid input value for enum todaily.game_status: "[value]"');
  });

  it("blanks the value in datetime errors (22007 and 22008)", () => {
    expect(
      firstErrorLine('ERROR: invalid input syntax for type timestamp with time zone: "2026-99-99x" (SQLSTATE 22007)'),
    ).toBe('invalid input syntax for type timestamp with time zone: "[value]"');
    expect(firstErrorLine('ERROR: date/time field value out of range: "2026-13-45" (SQLSTATE 22008)')).toBe(
      'date/time field value out of range: "[value]"',
    );
  });

  it("keeps column and relation names on a not-null violation (23502)", () => {
    const line = firstErrorLine(
      'ERROR: null value in column "username" of relation "profiles" violates not-null constraint (SQLSTATE 23502)\nDETAIL: Failing row contains (null, jane).',
    );
    expect(line).toBe('null value in column "username" of relation "profiles" violates not-null constraint');
  });

  it("converts literal backslash-n escapes to newlines before cutting", () => {
    const text = 'ERROR: bad value "jane-value"\\nDETAIL: Failing row contains (jane@example.com)';
    expect(firstErrorLine(text)).toBe('bad value "[value]"');
  });

  it("cuts DETAIL, CONTEXT, HINT and LINE in any letter case", () => {
    expect(firstErrorLine("ERROR: boom detail: Jane Doe")).toBe("boom");
    expect(firstErrorLine("ERROR: boom\nContext: row 3")).toBe("boom");
    expect(firstErrorLine("ERROR: boom hint: check row")).toBe("boom");
    expect(firstErrorLine("ERROR: syntax error Line 1: select jane")).toBe("syntax error");
  });

  it("unwraps the error and formattedError fields of a Management API body", () => {
    const byError = apiErrorMessage(400, JSON.stringify({ error: 'ERROR: invalid input syntax for type uuid: "zz-jane"' }));
    expect(byError).toBe('Management API request failed with HTTP 400: invalid input syntax for type uuid: "[value]"');
    const byFormatted = apiErrorMessage(
      400,
      JSON.stringify({ formattedError: { message: 'ERROR: invalid input value for enum x: "v-jane" (SQLSTATE 22P02)' } }),
    );
    expect(byFormatted).toBe(
      'Management API request failed with HTTP 400, SQLSTATE 22P02: invalid input value for enum x: "[value]"',
    );
    expect(byFormatted).not.toContain("jane");
  });

  it("redacts before it cuts, so a phone in the first line never shows", () => {
    expect(firstErrorLine("ERROR: bad value +44 7700 900123")).toBe("bad value [number]");
  });

  it("keeps the full postgres.js detail for the file, and prints code and first line only", () => {
    const err = Object.assign(new Error('duplicate key value violates unique constraint "profiles_pkey"'), {
      code: "23505",
      detail: DETAIL_LINE,
    });
    const safe = dbErrorFrom(err);
    expect(safe).toBeInstanceOf(DbError);
    expect(safe.message).toBe('local database error, SQLSTATE 23505: duplicate key value violates unique constraint "profiles_pkey"');
    for (const word of PERSONAL) expect(safe.message).not.toContain(word);
    expect(safe.raw).toContain("Jane Doe");
  });

  it("writes the raw body to last-error.txt in the given directory and drops the token from it", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "cutover-err-"));
    try {
      const token = "sbp_secrettokenvalue123";
      const file = writeRawError(path.join(dir, "nested"), `${REALISTIC_BODY} ${token}`, [token]);
      expect(path.basename(file)).toBe("last-error.txt");
      const text = readFileSync(file, "utf8");
      expect(text).toContain("Jane Doe");
      expect(text).not.toContain(token);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
