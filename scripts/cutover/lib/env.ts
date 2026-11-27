import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { config } from "dotenv";

let loaded = false;

/**
 * Root of the main checkout. From a worktree, `--git-common-dir` is the main repository's .git directory,
 * so its parent is the main checkout (where `.secrets/` lives). Falls back to the working directory.
 */
export function mainCheckoutRoot(cwd: string = process.cwd()): string {
  try {
    const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (common) return path.dirname(common);
  } catch {
    // Not inside a git checkout: use the working directory.
  }
  return cwd;
}

function normalise(p: string): string {
  return path.resolve(p).split(path.sep).join("/").toLowerCase();
}

/** True when the working directory is the main checkout (its repository top level). Fails closed: false if git fails. */
export function isMainCheckout(cwd: string = process.cwd()): boolean {
  try {
    const top = execFileSync("git", ["rev-parse", "--path-format=absolute", "--show-toplevel"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return top !== "" && normalise(top) === normalise(mainCheckoutRoot(cwd));
  } catch {
    return false;
  }
}

/**
 * Decides whether a command may read the default secrets file. Outside the main checkout the default file (the real
 * secrets) is refused unless CUTOVER_ENV names a file explicitly. Pure, so it can be tested.
 */
export function checkSecretsSource(opts: { explicit: boolean; isMain: boolean; purpose: string }): void {
  if (opts.explicit || opts.isMain) return;
  throw new Error(
    `${opts.purpose} is not run from the main checkout; set CUTOVER_ENV to a secrets file explicitly (the default file is refused here)`,
  );
}

/** Call before any command that is local-only (or merge-users) so the default secrets file is never read from a worktree. */
export function assertSecretsSource(purpose: string, cwd: string = process.cwd()): void {
  checkSecretsSource({ explicit: Boolean(process.env.CUTOVER_ENV), isMain: isMainCheckout(cwd), purpose });
}

/** CUTOVER_ENV overrides the default `<main checkout>/.secrets/cutover.env`. */
export function secretsFilePath(): string {
  const override = process.env.CUTOVER_ENV;
  if (override) return path.resolve(override);
  return path.join(mainCheckoutRoot(), ".secrets", "cutover.env");
}

/** Loads the secrets file once. Variables already set in the process environment win. A missing file is not an error. */
export function loadEnv(): void {
  if (loaded) return;
  loaded = true;
  const file = secretsFilePath();
  if (existsSync(file)) config({ path: file, quiet: true });
}

/** Returns a required variable. The error names the variable and never its value. */
export function required(name: string): string {
  loadEnv();
  const value = process.env[name];
  if (value === undefined || value.trim() === "") {
    throw new Error(`Missing required environment variable ${name}`);
  }
  return value;
}
