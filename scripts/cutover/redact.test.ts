import { describe, expect, it } from "vitest";
import { apiErrorMessage } from "./lib/mgmt";
import { clip, redact } from "./lib/redact";

describe("redact", () => {
  it("replaces email-looking strings", () => {
    const out = redact('duplicate key (email)=("jane.doe@example.com") already exists');
    expect(out).not.toContain("@");
    expect(out).toContain("[email]");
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
    expect(redact("syntax error at or near \"select\"")).toBe('syntax error at or near "select"');
  });

  it("clips long text", () => {
    expect(clip("a".repeat(400), 300)).toHaveLength(303);
  });
});

describe("Management API error text", () => {
  it("shows the status and a redacted body", () => {
    const token = "sbp_secrettokenvalue123";
    const message = apiErrorMessage(400, `{"message":"no rows for person@example.test with ${token}"}`, token);
    expect(message).toContain("HTTP 400");
    expect(message).not.toContain(token);
    expect(message).not.toContain("person@example.test");
  });
});
