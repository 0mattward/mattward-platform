import { execFileSync } from "node:child_process";
import postgres from "postgres";
import { dbErrorFrom } from "./errors";
import type { Row } from "./types";

let sql: postgres.Sql | undefined;

/**
 * Direct connection string of the local stack: LOCAL_DB_URL, else the DB_URL that `supabase status -o env`
 * prints in the current directory (the platform repo or a worktree of it).
 */
export function localDbUrl(): string {
  const fromEnv = process.env.LOCAL_DB_URL;
  if (fromEnv) return fromEnv;
  const out = execFileSync("npx -y supabase@3.4.0 status -o env", {
    cwd: process.cwd(),
    encoding: "utf8",
    shell: true,
    stdio: ["ignore", "pipe", "ignore"],
  });
  const match = /^DB_URL="?([^"\r\n]+)"?\s*$/m.exec(out);
  if (!match?.[1]) throw new Error("DB_URL not found in `supabase status -o env` output; is the local stack running?");
  return match[1];
}

/** Runs SQL on the local stack with the simple query protocol, so several statements run in one call. */
export async function localQuery(text: string): Promise<Row[]> {
  sql ??= postgres(localDbUrl(), { max: 1, prepare: false, onnotice: () => undefined, connect_timeout: 10 });
  try {
    const rows = await sql.unsafe(text).simple();
    return [...rows] as Row[];
  } catch (err) {
    throw dbErrorFrom(err);
  }
}

export async function closeLocal(): Promise<void> {
  if (sql) {
    await sql.end({ timeout: 5 });
    sql = undefined;
  }
}
