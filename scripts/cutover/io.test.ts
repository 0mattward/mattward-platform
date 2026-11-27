import path from "node:path";
import { describe, expect, it } from "vitest";
import { assertDumpDir, isSecretsPath } from "./lib/io";

describe("dump directories", () => {
  it("accepts paths with a .secrets segment, relative or absolute, either separator", () => {
    expect(isSecretsPath(".secrets/dumps/todaily")).toBe(true);
    expect(isSecretsPath("C:\\Users\\mattward\\Code\\mattward-platform\\.secrets\\dumps\\merge")).toBe(true);
    expect(isSecretsPath(path.join("/repo", ".secrets", "dumps"))).toBe(true);
  });

  it("refuses paths without an exact .secrets segment", () => {
    expect(isSecretsPath("/tmp/dumps")).toBe(false);
    expect(isSecretsPath("/repo/.secrets-old/dumps")).toBe(false);
    expect(isSecretsPath("/repo/secrets/dumps")).toBe(false);
  });

  it("does not accept a .secrets name that only appears after normalisation tricks", () => {
    // The resolved path has no .secrets segment, so `..` cannot smuggle one in.
    expect(isSecretsPath("/repo/.secrets/../../etc")).toBe(false);
  });

  it("refuses a non-secrets dump directory without an override", () => {
    expect(() => assertDumpDir("/tmp/dumps", { local: false, allowAny: false })).toThrow(/\.secrets/);
    expect(() => assertDumpDir("/tmp/dumps", { local: true, allowAny: false })).toThrow(/\.secrets/);
  });

  it("allows a non-secrets directory only with --local and --allow-any-dump-dir", () => {
    expect(() => assertDumpDir("/tmp/dumps", { local: true, allowAny: true })).not.toThrow();
    expect(() => assertDumpDir("/tmp/dumps", { local: false, allowAny: true })).toThrow(/--local/);
  });

  it("always accepts a .secrets directory, with or without the flag", () => {
    expect(() => assertDumpDir(".secrets/dumps/x", { local: false, allowAny: false })).not.toThrow();
  });
});
