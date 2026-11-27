import { randomUUID } from "node:crypto";

export interface AuthUser {
  id: string;
  email?: string | null;
  created_at?: string | null;
  last_sign_in_at?: string | null;
  [key: string]: unknown;
}

export interface AuthIdentity {
  id?: string;
  user_id: string;
  provider: string;
  provider_id: string;
  identity_data?: Record<string, unknown>;
  created_at?: string | null;
  updated_at?: string | null;
  last_sign_in_at?: string | null;
  [key: string]: unknown;
}

export interface SourceAuth {
  users: AuthUser[];
  identities: AuthIdentity[];
}

export type MergeCode =
  | "bad_owner"
  | "duplicate_email"
  | "duplicate_id"
  | "no_overlap"
  | "unexpected_overlap"
  | "owner_not_overlapping"
  | "id_collision"
  | "identity_conflict";

/**
 * Merge failures. The message never contains an email. The normalised emails involved are in `offendingEmails`,
 * which the CLI writes to a detail file and never prints.
 */
export class MergeError extends Error {
  readonly code: MergeCode;
  readonly offendingEmails: string[];

  constructor(code: MergeCode, message: string, offendingEmails: string[] = []) {
    super(message);
    this.name = "MergeError";
    this.code = code;
    this.offendingEmails = offendingEmails;
  }
}

export interface MergeInput {
  todaily: SourceAuth;
  dynastyff: SourceAuth;
  ownerEmail: string;
  newId?: () => string;
}

export interface MergeSummary {
  todaily_users: number;
  dynastyff_users: number;
  overlap: number;
  dropped_dynastyff_users: number;
  merged_users: number;
  identities_from_todaily: number;
  identities_from_dynastyff: number;
  identities_dropped: number;
  identities_orphaned: number;
  identities_synthesized: number;
  users_without_email: number;
  id_map_entries: number;
}

export interface MergeResult {
  users: AuthUser[];
  identities: AuthIdentity[];
  idMap: Record<string, string>;
  summary: MergeSummary;
}

/** Lower-cased, trimmed email, or null when there is none. */
export function normalizeEmail(email: unknown): string | null {
  if (typeof email !== "string") return null;
  const trimmed = email.trim().toLowerCase();
  return trimmed === "" ? null : trimmed;
}

function earlierIso(a: string | null | undefined, b: string | null | undefined): string | null {
  if (!a) return b ?? null;
  if (!b) return a;
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  if (Number.isNaN(ta) || Number.isNaN(tb)) return a;
  return tb < ta ? b : a;
}

function indexByEmail(users: readonly AuthUser[], source: string): Map<string, AuthUser> {
  const byEmail = new Map<string, AuthUser>();
  const dupes = new Set<string>();
  for (const user of users) {
    const key = normalizeEmail(user.email);
    if (key === null) continue;
    if (byEmail.has(key)) dupes.add(key);
    byEmail.set(key, user);
  }
  if (dupes.size > 0) {
    throw new MergeError(
      "duplicate_email",
      `${dupes.size} email(s) appear more than once in ${source}`,
      [...dupes].sort(),
    );
  }
  return byEmail;
}

function checkUniqueIds(users: readonly AuthUser[], source: string): void {
  const seen = new Set<string>();
  for (const user of users) {
    if (seen.has(user.id)) throw new MergeError("duplicate_id", `a user id appears twice in ${source}`);
    seen.add(user.id);
  }
}

/**
 * Merges the two auth exports by normalised email. Exactly one shared email is allowed, and it must be the owner's.
 * For that user, todaily's row (and id) is kept and created_at is the earlier of the two. Every other DynastyFF
 * user keeps its own id. The DynastyFF duplicate's identities are dropped. Users without an identity get an email
 * identity, as GoTrue writes for email users.
 */
export function mergeUsers(input: MergeInput): MergeResult {
  const owner = normalizeEmail(input.ownerEmail);
  if (owner === null) throw new MergeError("bad_owner", "the owner email is empty");
  const newId = input.newId ?? randomUUID;

  checkUniqueIds(input.todaily.users, "todaily");
  checkUniqueIds(input.dynastyff.users, "dynastyff");
  const tod = indexByEmail(input.todaily.users, "todaily");
  const dyn = indexByEmail(input.dynastyff.users, "dynastyff");

  const overlap = [...tod.keys()].filter((k) => dyn.has(k)).sort();
  if (overlap.length === 0) {
    throw new MergeError("no_overlap", "no email is shared by the two sources; expected the owner");
  }
  const unexpected = overlap.filter((k) => k !== owner);
  if (unexpected.length > 0) {
    throw new MergeError("unexpected_overlap", `${unexpected.length} unexpected shared email(s)`, unexpected);
  }
  if (!overlap.includes(owner)) {
    throw new MergeError("owner_not_overlapping", "the shared email is not the owner email");
  }

  // A DynastyFF id that is already a todaily id for a different email would merge two people.
  const todById = new Map(input.todaily.users.map((u) => [u.id, u] as const));
  const collidingEmails = new Set<string>();
  let collisionCount = 0;
  // Every DynastyFF user is checked, including users without an email: a shared id is the same person only when both
  // rows carry the same non-empty email.
  for (const user of input.dynastyff.users) {
    const other = todById.get(user.id);
    if (!other) continue;
    const keyA = normalizeEmail(user.email);
    const keyB = normalizeEmail(other.email);
    if (keyA !== null && keyA === keyB) continue;
    collisionCount++;
    for (const key of [keyA, keyB]) if (key) collidingEmails.add(key);
  }
  if (collisionCount > 0) {
    throw new MergeError(
      "id_collision",
      `${collisionCount} user id(s) exist in both sources for different emails`,
      [...collidingEmails].sort(),
    );
  }

  const ownerTod = tod.get(owner);
  const ownerDyn = dyn.get(owner);
  if (!ownerTod || !ownerDyn) throw new MergeError("owner_not_overlapping", "the owner is missing from a source");

  const mergedCreatedAt = earlierIso(ownerTod.created_at, ownerDyn.created_at);
  const users: AuthUser[] = input.todaily.users.map((u) =>
    normalizeEmail(u.email) === owner ? { ...u, created_at: mergedCreatedAt } : { ...u },
  );
  const dynKept = input.dynastyff.users.filter((u) => normalizeEmail(u.email) !== owner).map((u) => ({ ...u }));
  users.push(...dynKept);
  const keptDynIds = new Set(dynKept.map((u) => u.id));
  const todIds = new Set(input.todaily.users.map((u) => u.id));

  const identities: AuthIdentity[] = [];
  let fromTodaily = 0;
  let fromDynastyff = 0;
  let dropped = 0;
  let orphaned = 0;
  for (const identity of input.todaily.identities) {
    if (todIds.has(identity.user_id)) {
      identities.push({ ...identity });
      fromTodaily++;
    } else {
      orphaned++;
    }
  }
  for (const identity of input.dynastyff.identities) {
    if (identity.user_id === ownerDyn.id) {
      dropped++;
    } else if (keptDynIds.has(identity.user_id)) {
      identities.push({ ...identity });
      fromDynastyff++;
    } else {
      orphaned++;
    }
  }

  const withIdentity = new Set(identities.map((i) => i.user_id));
  let synthesized = 0;
  let noEmail = 0;
  for (const user of users) {
    if (withIdentity.has(user.id)) continue;
    if (!user.email) {
      noEmail++;
      continue;
    }
    identities.push({
      id: newId(),
      user_id: user.id,
      provider: "email",
      provider_id: user.id,
      identity_data: { sub: user.id, email: user.email, email_verified: true },
      created_at: user.created_at ?? null,
      updated_at: user.created_at ?? null,
      last_sign_in_at: user.last_sign_in_at ?? null,
    });
    synthesized++;
  }

  const providerKeys = new Set<string>();
  for (const identity of identities) {
    const key = `${identity.provider}\u0000${identity.provider_id}`;
    if (providerKeys.has(key)) {
      throw new MergeError("identity_conflict", "two identities share a provider and provider_id");
    }
    providerKeys.add(key);
  }

  const idMap: Record<string, string> = { [ownerDyn.id]: ownerTod.id };
  const summary: MergeSummary = {
    todaily_users: input.todaily.users.length,
    dynastyff_users: input.dynastyff.users.length,
    overlap: overlap.length,
    dropped_dynastyff_users: 1,
    merged_users: users.length,
    identities_from_todaily: fromTodaily,
    identities_from_dynastyff: fromDynastyff,
    identities_dropped: dropped,
    identities_orphaned: orphaned,
    identities_synthesized: synthesized,
    users_without_email: noEmail,
    id_map_entries: Object.keys(idMap).length,
  };
  return { users, identities, idMap, summary };
}
