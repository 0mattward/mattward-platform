// Merges the auth exports of both sources by email (PLAYBOOK T1.7 step 2). Local files only, no network.
// Usage: OWNER_EMAIL=... tsx scripts/cutover/merge-users.ts --todaily <dir> --dynastyff <dir> --out <dir>
// Prints counts only. On failure the offending emails go to <out>/merge-error.json, never to stdout.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { assertSecretsSource, required } from "./lib/env";
import { type AuthIdentity, type AuthUser, MergeError, mergeUsers } from "./lib/merge";
import { type Manifest, printTable, readJson, reportError, setErrorDir, writeJson } from "./lib/io";

function loadSource(dir: string): { users: AuthUser[]; identities: AuthIdentity[] } {
  const users = readJson<AuthUser[]>(path.join(dir, "auth_users.json"));
  const identities = readJson<AuthIdentity[]>(path.join(dir, "auth_identities.json"));
  const manifest = readJson<Manifest>(path.join(dir, "manifest.json"));
  if (manifest.counts.auth_users !== users.length || manifest.counts.auth_identities !== identities.length) {
    throw new Error(`${dir}: file row counts do not match the manifest`);
  }
  return { users, identities };
}

function main(): void {
  const { values } = parseArgs({
    options: {
      todaily: { type: "string" },
      dynastyff: { type: "string" },
      out: { type: "string" },
    },
    strict: true,
  });
  if (!values.todaily || !values.dynastyff || !values.out) {
    throw new Error("usage: --todaily <dir> --dynastyff <dir> --out <dir>");
  }
  const out = values.out;
  setErrorDir(out);
  mkdirSync(out, { recursive: true });
  const errorFile = path.join(out, "merge-error.json");
  rmSync(errorFile, { force: true });
  // OWNER_EMAIL is read from the secrets file: outside the main checkout that file must be named explicitly.
  assertSecretsSource("merge-users");

  const todaily = loadSource(values.todaily);
  const dynastyff = loadSource(values.dynastyff);
  const ownerEmail = required("OWNER_EMAIL");

  let result: ReturnType<typeof mergeUsers>;
  try {
    result = mergeUsers({ todaily, dynastyff, ownerEmail });
  } catch (err) {
    if (err instanceof MergeError) {
      writeFileSync(
        errorFile,
        JSON.stringify({ code: err.code, reason: err.message, emails: err.offendingEmails }, null, 2),
      );
      console.error(`merge failed (${err.code}): ${err.message}; ${err.offendingEmails.length} email(s) in ${errorFile}`);
      process.exitCode = 1;
      return;
    }
    throw err;
  }

  writeJson(path.join(out, "users.json"), result.users);
  writeJson(path.join(out, "identities.json"), result.identities);
  writeJson(path.join(out, "id_map.json"), result.idMap);
  writeJson(path.join(out, "summary.json"), result.summary);
  printTable(
    ["merge", "count"],
    Object.entries(result.summary).map(([name, n]) => [name, n]),
  );
  console.log(`merged dump written to ${out}`);
}

try {
  main();
} catch (err: unknown) {
  reportError(err, [process.env.SUPABASE_ACCESS_TOKEN]);
  process.exitCode = 1;
}
