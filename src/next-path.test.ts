import { describe, expect, it } from "vitest";
import { safeNextPath } from "./next-path.js";

describe("safeNextPath", () => {
  it.each([
    ["/", "/"],
    ["/today", "/today"],
    ["/groups/abc?tab=members", "/groups/abc?tab=members"],
    ["/ok?next=//x", "/ok?next=//x"],
    ["https://todaily.mattward.app/x?y=1", "https://todaily.mattward.app/x?y=1"],
    ["https://mattward.app/", "https://mattward.app/"],
    ["https://dynastyff.mattward.app/leagues", "https://dynastyff.mattward.app/leagues"],
    ["https://mattward.app:443/", "https://mattward.app/"],
  ])("allows %j", (input, expected) => {
    expect(safeNextPath(input)).toBe(expected);
  });

  it.each([
    "//evil.com",
    "///evil.com",
    "/\\evil.com",
    "/\\/evil.com",
    "\\\\evil.com",
    "https://mattward.app.evil.com",
    "https://evilmattward.app/",
    "https://mattward.app.evil.com/x",
    "javascript:alert(1)",
    "http://mattward.app/x",
    "https://user@mattward.app",
    "https://user:pass@mattward.app/",
    "https://mattward.app:8443/",
    "https://example.com/",
    "\t/x",
    "/x\n",
    "/x\r\nSet-Cookie: a=b",
    " /x",
    "x/relative",
    "data:text/html,hi",
  ])("rejects %j", (input) => {
    expect(safeNextPath(input)).toBe("/");
  });

  it.each([null, undefined, "", 42, { next: "/x" }, ["/x"]])("returns / for non-string or empty %j", (input) => {
    expect(safeNextPath(input)).toBe("/");
  });

  it("uses custom allowed hosts", () => {
    const opts = { allowedHosts: ["mattward.test"] };
    expect(safeNextPath("https://app.mattward.test/x", opts)).toBe("https://app.mattward.test/x");
    expect(safeNextPath("https://mattward.test/", opts)).toBe("https://mattward.test/");
    expect(safeNextPath("https://mattward.app/", opts)).toBe("/");
    expect(safeNextPath("https://mattward.test.evil.com/", opts)).toBe("/");
    expect(safeNextPath("/relative-still-ok", opts)).toBe("/relative-still-ok");
  });

  it("matches hosts case-insensitively", () => {
    expect(safeNextPath("https://TODAILY.MATTWARD.APP/x")).toBe("https://todaily.mattward.app/x");
  });
});
