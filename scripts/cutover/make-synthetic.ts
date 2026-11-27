// Writes synthetic dumps shaped like export.ts output, for the local rehearsal. No real data is involved.
// Usage: tsx scripts/cutover/make-synthetic.ts [--owner owner@example.test] [--out-dir .secrets/dumps]
// Writes <out-dir>/synthetic-todaily and <out-dir>/synthetic-dynastyff. Emails use the reserved .test domain.
import { randomBytes, randomUUID } from "node:crypto";
import path from "node:path";
import { parseArgs } from "node:util";
import { printTable, reportError, writeJson, writeTable } from "./lib/io";
import type { AuthIdentity, AuthUser } from "./lib/merge";

type Row = Record<string, unknown>;

const TIMESTAMP_A = "2026-03-01T12:00:00.000Z";
const TIMESTAMP_B = "2026-03-05T09:30:00.000Z";
const EARLIER_OWNER_CREATED = "2026-01-15T08:00:00.000Z";

function hex(bytes: number): string {
  return randomBytes(bytes).toString("hex");
}

function authUser(id: string, email: string, createdAt: string, withPassword: boolean): AuthUser {
  return {
    instance_id: "00000000-0000-0000-0000-000000000000",
    id,
    aud: "authenticated",
    role: "authenticated",
    email,
    encrypted_password: withPassword ? `$2a$10$${hex(22)}` : "",
    email_confirmed_at: createdAt,
    confirmation_token: "",
    recovery_token: "",
    raw_app_meta_data: { provider: "email", providers: ["email"] },
    raw_user_meta_data: {},
    is_super_admin: null,
    created_at: createdAt,
    updated_at: createdAt,
    last_sign_in_at: createdAt,
    confirmed_at: createdAt,
    is_anonymous: false,
  };
}

function emailIdentity(user: AuthUser): AuthIdentity {
  return {
    id: randomUUID(),
    user_id: user.id,
    provider: "email",
    provider_id: user.id,
    identity_data: { sub: user.id, email: user.email, email_verified: true, phone_verified: false },
    created_at: user.created_at ?? null,
    updated_at: user.created_at ?? null,
    last_sign_in_at: user.last_sign_in_at ?? null,
    email: user.email,
  };
}

interface Person {
  id: string;
  username: string;
  isAdmin: boolean;
}

/** Rows for every table of the todaily schema, consistent with its foreign keys and check constraints. */
function todailyTables(people: Person[]): Record<string, Row[]> {
  const [owner, a, b] = people;
  if (!owner || !a || !b) throw new Error("need three people at least");
  const gameA = randomUUID();
  const gameB = randomUUID();
  const group = randomUUID();
  const epochDate = "2026-01-01";

  const profiles = people.map((p, i) => ({
    id: p.id,
    username: p.username,
    display_name: `Synthetic ${i}`,
    avatar_emoji: "🎲",
    timezone: "UTC",
    is_admin: p.isAdmin,
    created_at: TIMESTAMP_A,
  }));

  const games = [
    {
      id: gameA,
      slug: "synth-game-a",
      name: "Synthetic A",
      aliases: [],
      url: null,
      status: "community",
      kind: "count",
      direction: "lower",
      max_value: null,
      unit: "guesses",
      def: null,
      epoch_date: null,
      epoch_number: null,
      created_by: owner.id,
      created_at: TIMESTAMP_A,
    },
    {
      id: gameB,
      slug: "synth-game-b",
      name: "Synthetic B",
      aliases: ["synth-b-alias"],
      url: null,
      status: "community",
      kind: "time",
      direction: "lower",
      max_value: null,
      unit: null,
      def: null,
      epoch_date: epochDate,
      epoch_number: 1,
      created_by: owner.id,
      created_at: TIMESTAMP_A,
    },
  ];

  const results: Row[] = [];
  for (const person of people) {
    for (const game of [gameA, gameB]) {
      for (const day of [1, 2]) {
        results.push({
          id: randomUUID(),
          user_id: person.id,
          game_id: game,
          puzzle_key: `d${day}`,
          puzzle_date: `2026-11-${String(20 + day).padStart(2, "0")}`,
          metric_value: 3 + day,
          failed: false,
          display_value: String(3 + day),
          flags: {},
          raw_text: "synthetic result",
          source: "manual",
          created_at: TIMESTAMP_B,
          tiebreak: 0,
        });
      }
    }
  }

  const groups = [
    {
      id: group,
      name: "Synthetic group",
      invite_code: hex(6),
      created_by: owner.id,
      created_at: TIMESTAMP_A,
      count_pre_join_results: false,
    },
  ];

  return {
    profiles,
    games,
    results,
    inbox_items: [
      {
        id: randomUUID(),
        user_id: a.id,
        raw_text: "synthetic inbox",
        source: "paste",
        status: "pending",
        resolved_result_id: null,
        created_at: TIMESTAMP_B,
        timezone: "UTC",
      },
    ],
    groups,
    group_members: [
      { group_id: group, user_id: owner.id, role: "owner", joined_at: TIMESTAMP_A, joined_on: "2026-01-01" },
      { group_id: group, user_id: a.id, role: "member", joined_at: TIMESTAMP_B, joined_on: "2026-03-05" },
      { group_id: group, user_id: b.id, role: "member", joined_at: TIMESTAMP_B, joined_on: "2026-03-05" },
    ],
    group_game_settings: [{ group_id: group, game_id: gameA, excluded: true }],
    ingest_tokens: [
      {
        id: randomUUID(),
        user_id: owner.id,
        name: "synthetic token",
        token_hash: hex(32),
        token_prefix: hex(4),
        created_at: TIMESTAMP_A,
        last_used_at: null,
        revoked_at: null,
      },
    ],
    admin_audit: [
      {
        id: randomUUID(),
        admin_id: owner.id,
        action: "game_update",
        game_id: gameA,
        detail: {},
        created_at: TIMESTAMP_B,
      },
    ],
  };
}

/** Writes one dump directory in the export.ts layout. Returns the counts that went into the manifest. */
function writeDump(
  dir: string,
  label: { source: string; ref: string },
  parts: { users: AuthUser[]; identities: AuthIdentity[]; tables?: Record<string, Row[]> },
): Record<string, number> {
  const counts: Record<string, number> = { auth_users: parts.users.length, auth_identities: parts.identities.length };
  writeJson(path.join(dir, "auth_users.json"), parts.users);
  writeJson(path.join(dir, "auth_identities.json"), parts.identities);
  for (const [table, rows] of Object.entries(parts.tables ?? {})) {
    writeTable(dir, table, rows);
    counts[table] = rows.length;
  }
  if (parts.tables) writeJson(path.join(dir, "sequences.json"), []);
  writeJson(path.join(dir, "manifest.json"), {
    ...label,
    exportedAt: new Date().toISOString(),
    counts,
    sequences: 0,
  });
  return counts;
}

function main(): void {
  const { values } = parseArgs({
    options: {
      owner: { type: "string", default: "owner@example.test" },
      "out-dir": { type: "string", default: path.join(".secrets", "dumps") },
    },
    strict: true,
  });
  const owner = values.owner;
  if (!owner.endsWith(".test")) throw new Error("--owner must be a .test address");
  const outDir = values["out-dir"];

  // todaily source: the owner plus three users, all with a password hash (which the import must not copy).
  const people: Person[] = [
    { id: randomUUID(), username: "synth_owner", isAdmin: true },
    { id: randomUUID(), username: "synth_user1", isAdmin: false },
    { id: randomUUID(), username: "synth_user2", isAdmin: false },
    { id: randomUUID(), username: "synth_user3", isAdmin: false },
  ];
  const todailyUsers = people.map((p, i) =>
    authUser(p.id, i === 0 ? owner : `user${i}@example.test`, i === 0 ? TIMESTAMP_B : TIMESTAMP_A, true),
  );
  const todailyIdentities = todailyUsers.map(emailIdentity);
  const todailyCounts = writeDump(
    path.join(outDir, "synthetic-todaily"),
    { source: "synthetic-todaily", ref: "synthetic" },
    { users: todailyUsers, identities: todailyIdentities, tables: todailyTables(people) },
  );

  // dynastyff source: the owner (different case and whitespace, earlier created_at), two other users.
  // dyn2 has no identity row, to exercise the synthesis in merge-users.
  const dynOwner = authUser(randomUUID(), `  ${owner.toUpperCase()} `, EARLIER_OWNER_CREATED, false);
  const dynOne = authUser(randomUUID(), "dyn1@example.test", TIMESTAMP_B, false);
  const dynTwo = authUser(randomUUID(), "dyn2@example.test", TIMESTAMP_B, false);
  const dynCounts = writeDump(
    path.join(outDir, "synthetic-dynastyff"),
    { source: "synthetic-dynastyff", ref: "synthetic" },
    { users: [dynOwner, dynOne, dynTwo], identities: [emailIdentity(dynOwner), emailIdentity(dynOne)] },
  );

  printTable(
    ["dump", "table", "rows"],
    [
      ...Object.entries(todailyCounts).map(([t, n]) => ["synthetic-todaily", t, n] as (string | number)[]),
      ...Object.entries(dynCounts).map(([t, n]) => ["synthetic-dynastyff", t, n] as (string | number)[]),
    ],
  );
}

try {
  main();
} catch (err: unknown) {
  reportError(err, [process.env.SUPABASE_ACCESS_TOKEN]);
  process.exitCode = 1;
}
