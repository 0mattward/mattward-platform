import { describe, expect, it } from "vitest";
import { cookieDomainForHost, readAuthEnv } from "./env.js";

const base = { SUPABASE_URL: "https://u.supabase.co", SUPABASE_ANON_KEY: "pk" };

describe("COOKIE_DOMAIN validation", () => {
  it.each([".mattward.app", ".mattward.test", ".sub.mattward.app", ".MATTWARD.app"])("accepts %j", (d) => {
    expect(readAuthEnv({ ...base, COOKIE_DOMAIN: d }).cookieDomain).toBe(d);
  });

  it.each([".", ".app", "..", "..mattward.app", ".mattward.app.", ".mattward_app.com", ".mattward.app/x", "mattward.app"])(
    "rejects %j",
    (d) => {
      expect(() => readAuthEnv({ ...base, COOKIE_DOMAIN: d })).toThrow(/COOKIE_DOMAIN/);
    },
  );

  it("trims surrounding whitespace", () => {
    expect(readAuthEnv({ ...base, COOKIE_DOMAIN: "  .mattward.app \n" }).cookieDomain).toBe(".mattward.app");
  });

  it("treats a whitespace-only value as unset", () => {
    expect(readAuthEnv({ ...base, COOKIE_DOMAIN: "   " }).cookieDomain).toBeUndefined();
  });

  it("reads a custom cookie domain variable and names it in errors", () => {
    expect(readAuthEnv({ PUB_URL: "https://u", PUB_KEY: "k", SHARED_COOKIE: ".mattward.app" }, {
      urlVar: "PUB_URL",
      keyVar: "PUB_KEY",
      cookieDomainVar: "SHARED_COOKIE",
    }).cookieDomain).toBe(".mattward.app");
    expect(() => readAuthEnv({ ...base, SHARED_COOKIE: "." }, { cookieDomainVar: "SHARED_COOKIE" })).toThrow(/SHARED_COOKIE/);
  });
});

describe("cookieDomainForHost", () => {
  it("returns the cookie domain for the bare domain and its subdomains", () => {
    expect(cookieDomainForHost("mattward.app", ".mattward.app")).toBe(".mattward.app");
    expect(cookieDomainForHost("todaily.mattward.app", ".mattward.app")).toBe(".mattward.app");
    expect(cookieDomainForHost("a.b.mattward.app", ".mattward.app")).toBe(".mattward.app");
  });

  it("ignores case and a port", () => {
    expect(cookieDomainForHost("Todaily.MattWard.App:443", ".mattward.app")).toBe(".mattward.app");
  });

  it("returns undefined for Vercel preview hosts", () => {
    expect(cookieDomainForHost("mattward-app-git-p1-homepage.vercel.app", ".mattward.app")).toBeUndefined();
    expect(cookieDomainForHost("mattward-app.vercel.app", ".mattward.app")).toBeUndefined();
  });

  it("does not match look-alike hosts", () => {
    expect(cookieDomainForHost("evilmattward.app", ".mattward.app")).toBeUndefined();
    expect(cookieDomainForHost("mattward.app.evil.com", ".mattward.app")).toBeUndefined();
  });

  it("returns undefined when no cookie domain is configured", () => {
    expect(cookieDomainForHost("todaily.mattward.app", undefined)).toBeUndefined();
    expect(cookieDomainForHost("localhost:3000", undefined)).toBeUndefined();
  });

  it("returns undefined for localhost even with a cookie domain", () => {
    expect(cookieDomainForHost("localhost:3000", ".mattward.app")).toBeUndefined();
  });
});
