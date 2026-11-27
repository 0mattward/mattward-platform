import { describe, expect, it } from "vitest";
import { safeNextPath } from "./next-path.js";

/**
 * Whatever safeNextPath returns must be safe to put in a Location header and resolve
 * against the app origin: either a path on the same origin, or https on an allowed host.
 */
function resolvesSafely(result: string, allowed = ["mattward.app"]): boolean {
  const base = "https://todaily.mattward.app";
  const u = new URL(result, base);
  if (u.origin === base) return true;
  return u.protocol === "https:" && allowed.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`));
}

describe("safeNextPath hostile inputs", () => {
  it.each([
    "https://mattward.app%2F@evil.com",
    "https://mattward.app%2F@evil.com/x",
    "https://mattward.app@evil.com",
    "https://evil.com#.mattward.app",
    "https://evil.com?.mattward.app",
    "https://evil.com/.mattward.app",
    "https://evil.com\\.mattward.app",
    "https://evil.com%2F.mattward.app",
    "https://xn--mattward-9ib.app/",
    "https://xn--80ak6aa92e.com/",
    "https://mattward.app.xn--evil/",
    "https://[::1]/",
    "https://[::ffff:127.0.0.1]/",
    "https://127.0.0.1/",
    "https://2130706433/",
    "https://0x7f.1/",
    "https://mattward.app:0/",
    "https://mattward.app:65535/",
    "ftp://mattward.app/",
    "//mattward.app/x",
    "/\t/evil.com",
    "/\n/evil.com",
    "/\r/evil.com",
    "/\u0000/evil.com",
    " /x",
    " /x",
    "///\\evil.com",
    "/ /evil.com\\",
    "https:\\\\mattward.app",
    "https:/\\mattward.app",
    "HTTPS://evil.com",
    "mattward.app/x",
    "https://",
    "https:///evil.com",
    "//",
    "javascript://mattward.app/%0aalert(1)",
    "JaVaScRiPt:alert(1)",
    "vbscript:x",
    "file:///etc/passwd",
    "blob:https://mattward.app/uuid",
    "about:blank",
  ])("rejects %j", (input) => {
    expect(safeNextPath(input)).toBe("/");
  });

  it("treats percent-encoded slashes as an ordinary same-origin path", () => {
    // Browsers do not percent-decode a Location value, so "/%2F%2Fevil.com" stays a path on
    // our own origin (resolves to https://<our-host>/%2F%2Fevil.com). Safe as long as the
    // caller does not decodeURIComponent the result before redirecting.
    for (const input of ["/%2F%2Fevil.com", "/%2f%2fevil.com", "/%5Cevil.com", "/%09/evil.com"]) {
      const out = safeNextPath(input);
      expect(out).toBe(input);
      expect(new URL(out, "https://todaily.mattward.app").origin).toBe("https://todaily.mattward.app");
    }
  });

  it("only allows same-origin paths that stay on origin when resolved", () => {
    for (const input of ["/..//evil.com", "/.//evil.com", "/a/../..//evil.com", "/@evil.com", "/?//evil.com", "/#//evil.com"]) {
      expect(resolvesSafely(safeNextPath(input))).toBe(true);
    }
  });

  it("normalizes uppercase hosts", () => {
    expect(safeNextPath("https://MATTWARD.APP/x")).toBe("https://mattward.app/x");
    expect(safeNextPath("https://Todaily.MattWard.App/x")).toBe("https://todaily.mattward.app/x");
  });

  it("does not accept a trailing-dot host (fails closed)", () => {
    expect(safeNextPath("https://mattward.app./")).toBe("/");
    expect(safeNextPath("https://todaily.mattward.app./")).toBe("/");
  });

  it("does not accept an empty leading label", () => {
    expect(resolvesSafely(safeNextPath("https://.mattward.app/"))).toBe(true);
  });

  it("treats unicode lookalikes correctly", () => {
    // Ideographic full stop normalizes to the real host, which is legitimately allowed.
    expect(safeNextPath("https://mattward。app/x")).toBe("https://mattward.app/x");
    // Cyrillic a is a different host.
    expect(safeNextPath("https://mаttward.app/")).toBe("/");
  });

  it("handles very long input without throwing", () => {
    const longPath = "/" + "a".repeat(100_000);
    expect(() => safeNextPath(longPath)).not.toThrow();
    expect(safeNextPath(longPath)).toBe(longPath);
    expect(safeNextPath("https://" + "a".repeat(100_000) + ".evil.com/")).toBe("/");
    expect(() => safeNextPath("https://" + "a".repeat(100_000) + ".mattward.app/")).not.toThrow();
    expect(safeNextPath("/" + "/".repeat(100_000))).toBe("/");
  });

  it("always returns a safe result for a fuzz of mixed inputs", () => {
    const parts = ["/", "//", "\\", "%2F", "%5C", "@", ":", "#", "?", ".", "evil.com", "mattward.app", "https:", "\t", " ", "a", "..", "%00"];
    let seed = 12345;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    for (let i = 0; i < 5000; i++) {
      let s = "";
      const n = 1 + Math.floor(rnd() * 8);
      for (let j = 0; j < n; j++) s += parts[Math.floor(rnd() * parts.length)];
      const out = safeNextPath(s);
      expect(resolvesSafely(out), `input ${JSON.stringify(s)} -> ${JSON.stringify(out)}`).toBe(true);
      expect(out.startsWith("//")).toBe(false);
    }
  });
});
