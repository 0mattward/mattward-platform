#!/usr/bin/env node
// Copies @mattward/auth sources (no tests) into an app repo as src/lib/mattward-auth/.
// Usage: node scripts/sync-auth.mjs <app repo path> [--check]
// --check exits 1 if the app's copy differs from what this script would write.
//
// Why a synced copy and not a package: npm 12 refuses git and remote-tarball dependencies by
// default (allow-git=none, allow-remote=none), and publishing to a registry needs an account.
import { readFileSync, readdirSync, writeFileSync, mkdirSync, existsSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = join(root, "packages", "auth", "src");
const { version } = JSON.parse(readFileSync(join(root, "packages", "auth", "package.json"), "utf8"));

const [appPath, flag] = process.argv.slice(2);
if (!appPath) {
  console.error("usage: node scripts/sync-auth.mjs <app repo path> [--check]");
  process.exit(2);
}
const outDir = join(appPath, "src", "lib", "mattward-auth");
const header = `/* eslint-disable */
// Generated from mattward-platform packages/auth v${version}. Do not edit here: change it in\n// mattward-platform and run \`node scripts/sync-auth.mjs <this repo>\`.\n`;

const files = readdirSync(srcDir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
const wanted = new Map();
for (const f of files) {
  const body = readFileSync(join(srcDir, f), "utf8")
    // Relative imports: drop the .js suffix (the package compiles with NodeNext-style specifiers;
    // apps use bundler resolution on the .ts sources).
    .replace(/(from\s+["']\.\/[\w-]+)\.js(["'])/g, "$1$2");
  wanted.set(f, header + body);
}

if (flag === "--check") {
  let ok = existsSync(outDir);
  const present = ok ? readdirSync(outDir).filter((f) => f.endsWith(".ts")) : [];
  if (present.length !== wanted.size) ok = false;
  for (const [f, body] of wanted) {
    const p = join(outDir, f);
    if (!existsSync(p) || readFileSync(p, "utf8").replace(/\r\n/g, "\n") !== body.replace(/\r\n/g, "\n")) ok = false;
  }
  console.log(ok ? `mattward-auth copy is current (v${version})` : `mattward-auth copy is stale; run node scripts/sync-auth.mjs ${appPath}`);
  process.exit(ok ? 0 : 1);
}

if (existsSync(outDir)) rmSync(outDir, { recursive: true });
mkdirSync(outDir, { recursive: true });
for (const [f, body] of wanted) writeFileSync(join(outDir, f), body);
console.log(`wrote ${wanted.size} files to ${outDir} (v${version})`);
