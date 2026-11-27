import { closeLocal, localQuery } from "./local";
import { query as mgmtQuery } from "./mgmt";
import type { Runner } from "./types";

export type { Runner } from "./types";

/** Local: the direct Postgres connection of the local stack. Hosted: the Management API for `ref`. */
export function runnerFor(target: { local: true } | { local: false; ref: string }): Runner {
  if (target.local) return (text) => localQuery(text);
  const ref = target.ref;
  return (text) => mgmtQuery(ref, text);
}

export async function disposeRunner(): Promise<void> {
  await closeLocal();
}
