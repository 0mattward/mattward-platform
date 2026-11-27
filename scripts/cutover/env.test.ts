import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Uses a fake secrets file through CUTOVER_ENV. The real .secrets/cutover.env is never read here.
describe("env", () => {
  let dir: string;
  const saved = { ...process.env };

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "cutover-env-test-"));
    vi.resetModules();
  });

  afterEach(() => {
    process.env = { ...saved };
    rmSync(dir, { recursive: true, force: true });
    vi.resetModules();
  });

  it("loads variables from the file named by CUTOVER_ENV", async () => {
    const file = path.join(dir, "fake.env");
    writeFileSync(file, "CUTOVER_TEST_VALUE=from-fake-file\n");
    process.env.CUTOVER_ENV = file;
    delete process.env.CUTOVER_TEST_VALUE;
    const { required } = await import("./lib/env");
    expect(required("CUTOVER_TEST_VALUE")).toBe("from-fake-file");
  });

  it("throws naming the variable only when it is missing", async () => {
    const file = path.join(dir, "empty.env");
    writeFileSync(file, "OTHER=1\n");
    process.env.CUTOVER_ENV = file;
    delete process.env.CUTOVER_MISSING_VAR;
    const { required } = await import("./lib/env");
    expect(() => required("CUTOVER_MISSING_VAR")).toThrowError(
      new Error("Missing required environment variable CUTOVER_MISSING_VAR"),
    );
  });

  it("treats a blank value as missing", async () => {
    const file = path.join(dir, "blank.env");
    writeFileSync(file, "CUTOVER_BLANK=   \n");
    process.env.CUTOVER_ENV = file;
    delete process.env.CUTOVER_BLANK;
    const { required } = await import("./lib/env");
    expect(() => required("CUTOVER_BLANK")).toThrow("CUTOVER_BLANK");
  });

  it("prefers a variable already in the process environment over the file", async () => {
    const file = path.join(dir, "override.env");
    writeFileSync(file, "CUTOVER_PRECEDENCE=from-file\n");
    process.env.CUTOVER_ENV = file;
    process.env.CUTOVER_PRECEDENCE = "from-shell";
    const { required } = await import("./lib/env");
    expect(required("CUTOVER_PRECEDENCE")).toBe("from-shell");
  });
});
