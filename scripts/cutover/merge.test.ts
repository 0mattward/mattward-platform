import { describe, expect, it } from "vitest";
import { type AuthIdentity, type AuthUser, MergeError, mergeUsers, type SourceAuth } from "./lib/merge";

const OWNER = "owner@example.test";
let seq = 0;
const nextId = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`;

function user(id: string, email: string | null, createdAt = "2026-03-01T00:00:00.000Z"): AuthUser {
  return { id, email, created_at: createdAt, last_sign_in_at: createdAt };
}

function identityFor(u: AuthUser): AuthIdentity {
  return {
    id: `ident-${u.id}`,
    user_id: u.id,
    provider: "email",
    provider_id: u.id,
    identity_data: { sub: u.id, email: u.email },
  };
}

function source(users: AuthUser[], withIdentities: AuthUser[] = users): SourceAuth {
  return { users, identities: withIdentities.map(identityFor) };
}

const T_OWNER = "10000000-0000-4000-8000-000000000001";
const D_OWNER = "20000000-0000-4000-8000-000000000001";
const T_A = "10000000-0000-4000-8000-000000000002";
const D_B = "20000000-0000-4000-8000-000000000002";

function baseInput() {
  return {
    todaily: source([user(T_OWNER, OWNER, "2026-03-01T00:00:00.000Z"), user(T_A, "a@example.test")]),
    dynastyff: source([user(D_OWNER, OWNER, "2026-01-15T00:00:00.000Z"), user(D_B, "b@example.test")]),
    ownerEmail: OWNER,
    newId: nextId,
  };
}

function expectMergeError(fn: () => unknown, code: string): MergeError {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(MergeError);
    expect((err as MergeError).code).toBe(code);
    return err as MergeError;
  }
  throw new Error(`expected MergeError ${code}`);
}

describe("mergeUsers", () => {
  it("merges with exactly one overlap (the owner) and keeps todaily's id", () => {
    const result = mergeUsers(baseInput());
    expect(result.users.map((u) => u.id).sort()).toEqual([T_A, T_OWNER, D_B].sort());
    expect(result.idMap).toEqual({ [D_OWNER]: T_OWNER });
    expect(result.summary.overlap).toBe(1);
    expect(result.summary.merged_users).toBe(3);
  });

  it("keeps the earlier created_at for the overlapping user", () => {
    const result = mergeUsers(baseInput());
    const owner = result.users.find((u) => u.id === T_OWNER);
    expect(owner?.created_at).toBe("2026-01-15T00:00:00.000Z");
    const other = result.users.find((u) => u.id === T_A);
    expect(other?.created_at).toBe("2026-03-01T00:00:00.000Z");
  });

  it("keeps todaily's created_at when it is the earlier one", () => {
    const input = baseInput();
    input.todaily = source([user(T_OWNER, OWNER, "2025-12-01T00:00:00.000Z")]);
    input.dynastyff = source([user(D_OWNER, OWNER, "2026-01-15T00:00:00.000Z")]);
    const result = mergeUsers(input);
    expect(result.users[0]?.created_at).toBe("2025-12-01T00:00:00.000Z");
  });

  it("matches emails case-insensitively and ignoring surrounding whitespace", () => {
    const input = baseInput();
    input.dynastyff = source([user(D_OWNER, "  Owner@Example.TEST ", "2026-01-15T00:00:00.000Z")]);
    const result = mergeUsers(input);
    expect(result.idMap).toEqual({ [D_OWNER]: T_OWNER });
    expect(result.users).toHaveLength(2);
  });

  it("fails when no email is shared", () => {
    const input = baseInput();
    input.dynastyff = source([user(D_B, "b@example.test")]);
    expectMergeError(() => mergeUsers(input), "no_overlap");
  });

  it("fails on an unexpected overlap besides the owner, and names only the extra email", () => {
    const input = baseInput();
    input.dynastyff = source([user(D_OWNER, OWNER), user(D_B, "a@example.test")]);
    const err = expectMergeError(() => mergeUsers(input), "unexpected_overlap");
    expect(err.offendingEmails).toEqual(["a@example.test"]);
    expect(err.message).not.toContain("@");
  });

  it("fails when the only overlap is not the owner", () => {
    const input = baseInput();
    input.ownerEmail = "someone@example.test";
    input.dynastyff = source([user(D_B, "a@example.test")]);
    input.todaily = source([user(T_OWNER, OWNER), user(T_A, "a@example.test")]);
    expectMergeError(() => mergeUsers(input), "unexpected_overlap");
  });

  it("fails on a duplicate email within one source", () => {
    const input = baseInput();
    input.todaily = source([user(T_OWNER, OWNER), user(T_A, "a@example.test"), user(T_A + "1", "A@example.test")]);
    const err = expectMergeError(() => mergeUsers(input), "duplicate_email");
    expect(err.offendingEmails).toEqual(["a@example.test"]);
  });

  it("fails when a DynastyFF id is a todaily id for a different email", () => {
    const input = baseInput();
    input.dynastyff = source([user(D_OWNER, OWNER), user(T_A, "clash@example.test")]);
    const err = expectMergeError(() => mergeUsers(input), "id_collision");
    expect(err.offendingEmails).toContain("clash@example.test");
    expect(err.offendingEmails).toContain("a@example.test");
  });

  it("fails when a DynastyFF user without an email shares an id with a todaily user", () => {
    const input = baseInput();
    input.dynastyff = source([user(D_OWNER, OWNER), { id: T_A, email: null, created_at: "2026-03-01T00:00:00.000Z" }]);
    expectMergeError(() => mergeUsers(input), "id_collision");
  });

  it("fails when a shared id has no email on the todaily side either", () => {
    const input = baseInput();
    input.todaily = source([user(T_OWNER, OWNER), { id: T_A, email: null, created_at: "2026-03-01T00:00:00.000Z" }]);
    input.dynastyff = source([user(D_OWNER, OWNER), { id: T_A, email: null, created_at: "2026-03-01T00:00:00.000Z" }]);
    expectMergeError(() => mergeUsers(input), "id_collision");
  });

  it("drops the DynastyFF duplicate's identities and keeps the other users' identities", () => {
    const result = mergeUsers(baseInput());
    const providerIds = result.identities.map((i) => i.provider_id).sort();
    expect(providerIds).not.toContain(D_OWNER);
    expect(providerIds).toContain(D_B);
    expect(providerIds).toContain(T_OWNER);
    expect(result.summary.identities_dropped).toBe(1);
  });

  it("synthesises an email identity for a user without one", () => {
    const input = baseInput();
    input.dynastyff = { users: [user(D_OWNER, OWNER), user(D_B, "b@example.test")], identities: [] };
    const result = mergeUsers(input);
    const synthesised = result.identities.find((i) => i.user_id === D_B);
    expect(synthesised?.provider).toBe("email");
    expect(synthesised?.provider_id).toBe(D_B);
    expect(synthesised?.identity_data).toMatchObject({ sub: D_B, email: "b@example.test", email_verified: true });
    // The todaily fixture gives every user an identity, so only the DynastyFF user without one is synthesised.
    expect(result.summary.identities_synthesized).toBe(1);
  });

  it("never puts an email in an error message", () => {
    const input = baseInput();
    input.todaily = source([user(T_OWNER, OWNER), user(T_A, "a@example.test"), user(T_A + "1", "a@example.test")]);
    try {
      mergeUsers(input);
      throw new Error("expected failure");
    } catch (err) {
      expect((err as Error).message).not.toMatch(/@/);
    }
  });

  it("rejects an empty owner email", () => {
    const input = baseInput();
    input.ownerEmail = "   ";
    expectMergeError(() => mergeUsers(input), "bad_owner");
  });
});
