import { describe, expect, it } from "vitest";
import { getCookieOptions } from "./cookies.js";

describe("getCookieOptions", () => {
  it("sets the shared domain in production", () => {
    expect(getCookieOptions({ cookieDomain: ".mattward.app", secure: true })).toEqual({
      domain: ".mattward.app",
      path: "/",
      sameSite: "lax",
      secure: true,
    });
  });

  it("leaves the domain unset for host-only cookies", () => {
    const opts = getCookieOptions({ cookieDomain: undefined, secure: false });
    expect(opts.domain).toBeUndefined();
    expect(opts.secure).toBe(false);
    expect(opts.path).toBe("/");
    expect(opts.sameSite).toBe("lax");
  });

  it("treats an empty cookie domain as unset", () => {
    expect(getCookieOptions({ cookieDomain: "", secure: false }).domain).toBeUndefined();
  });

  it("never sets httpOnly, because the browser client reads the cookie", () => {
    expect(getCookieOptions({ cookieDomain: ".mattward.app", secure: true })).not.toHaveProperty("httpOnly");
  });
});
