import { describe, expect, it } from "vitest";
import { safeNextPath } from "./next-path.js";

describe("safeNextPath allowedHosts sanitizing", () => {
  it("drops an empty allowed host, so nothing absolute is allowed", () => {
    expect(safeNextPath("https://mattward.app/", { allowedHosts: [""] })).toBe("/");
    expect(safeNextPath("https://todaily.mattward.app/", { allowedHosts: [""] })).toBe("/");
    expect(safeNextPath("/still-relative", { allowedHosts: [""] })).toBe("/still-relative");
  });

  it("trims and lowercases allowed hosts", () => {
    expect(safeNextPath("https://mattward.app/", { allowedHosts: [" Mattward.App "] })).toBe("https://mattward.app/");
    expect(safeNextPath("https://todaily.mattward.app/x", { allowedHosts: [" Mattward.App "] })).toBe(
      "https://todaily.mattward.app/x",
    );
  });

  it("strips a leading dot from allowed hosts", () => {
    expect(safeNextPath("https://todaily.mattward.app/", { allowedHosts: [".mattward.app"] })).toBe(
      "https://todaily.mattward.app/",
    );
  });

  it("drops allowed hosts ending in a dot (fails closed)", () => {
    expect(safeNextPath("https://mattward.app/", { allowedHosts: ["mattward.app."] })).toBe("/");
    expect(safeNextPath("https://mattward.app./", { allowedHosts: ["mattward.app"] })).toBe("/");
  });
});

describe("safeNextPath allowHttpForDev", () => {
  it("rejects http by default, even for an allowed host", () => {
    expect(safeNextPath("http://todaily.mattward.test:3001/x", { allowedHosts: ["mattward.test"] })).toBe("/");
  });

  it("accepts http on any port for an allowed host when enabled", () => {
    expect(
      safeNextPath("http://todaily.mattward.test:3001/x", { allowedHosts: ["mattward.test"], allowHttpForDev: true }),
    ).toBe("http://todaily.mattward.test:3001/x");
    expect(safeNextPath("http://mattward.test/", { allowedHosts: ["mattward.test"], allowHttpForDev: true })).toBe(
      "http://mattward.test/",
    );
  });

  it("still rejects http for a host that is not allowed", () => {
    expect(safeNextPath("http://evil.com:3001/", { allowedHosts: ["mattward.test"], allowHttpForDev: true })).toBe("/");
  });

  it("still rejects http userinfo and other schemes", () => {
    const opts = { allowedHosts: ["mattward.test"], allowHttpForDev: true };
    expect(safeNextPath("http://user@todaily.mattward.test:3001/", opts)).toBe("/");
    expect(safeNextPath("ftp://todaily.mattward.test/", opts)).toBe("/");
    expect(safeNextPath("javascript://todaily.mattward.test/%0aalert(1)", opts)).toBe("/");
  });

  it("keeps the https port rule when enabled", () => {
    expect(safeNextPath("https://todaily.mattward.test:3001/", { allowedHosts: ["mattward.test"], allowHttpForDev: true })).toBe("/");
  });
});
