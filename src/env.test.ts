import { describe, expect, it } from "vitest";
import { readAuthEnv } from "./env.js";

describe("readAuthEnv", () => {
  it("reads the default variable names", () => {
    expect(
      readAuthEnv({ SUPABASE_URL: "https://x.supabase.co", SUPABASE_ANON_KEY: "pk", COOKIE_DOMAIN: ".mattward.app" }),
    ).toEqual({ url: "https://x.supabase.co", key: "pk", cookieDomain: ".mattward.app" });
  });

  it("returns an undefined cookie domain when COOKIE_DOMAIN is unset or empty", () => {
    const base = { SUPABASE_URL: "http://127.0.0.1:54321", SUPABASE_ANON_KEY: "pk" };
    expect(readAuthEnv(base).cookieDomain).toBeUndefined();
    expect(readAuthEnv({ ...base, COOKIE_DOMAIN: "" }).cookieDomain).toBeUndefined();
  });

  it("supports custom variable names", () => {
    const env = { NEXT_PUBLIC_SUPABASE_URL: "https://u", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "k" };
    expect(
      readAuthEnv(env, { urlVar: "NEXT_PUBLIC_SUPABASE_URL", keyVar: "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY" }),
    ).toEqual({ url: "https://u", key: "k", cookieDomain: undefined });
  });

  it("throws naming the missing URL variable", () => {
    expect(() => readAuthEnv({ SUPABASE_ANON_KEY: "pk" })).toThrow(/SUPABASE_URL/);
  });

  it("throws naming the missing key variable", () => {
    expect(() => readAuthEnv({ SUPABASE_URL: "https://u" })).toThrow(/SUPABASE_ANON_KEY/);
  });

  it("names the custom variable when it is missing", () => {
    expect(() => readAuthEnv({}, { urlVar: "PUB_URL", keyVar: "PUB_KEY" })).toThrow(/PUB_URL/);
    expect(() => readAuthEnv({ PUB_URL: "https://u" }, { urlVar: "PUB_URL", keyVar: "PUB_KEY" })).toThrow(/PUB_KEY/);
  });

  it("rejects a COOKIE_DOMAIN without a leading dot", () => {
    expect(() =>
      readAuthEnv({ SUPABASE_URL: "https://u", SUPABASE_ANON_KEY: "pk", COOKIE_DOMAIN: "mattward.app" }),
    ).toThrow(/COOKIE_DOMAIN/);
  });
});
