import { describe, expect, it, vi } from "vitest";
import { OTP_EXPIRY_SECONDS, OTP_LENGTH, sendCode, signOutEverywhere, verifyCode, type AnySupabaseClient } from "./otp.js";

function fakeClient() {
  const auth = {
    signInWithOtp: vi.fn(async (_args: unknown) => ({ data: {}, error: null })),
    verifyOtp: vi.fn(async (_args: unknown) => ({ data: {}, error: null })),
    signOut: vi.fn(async (_args: unknown) => ({ error: null })),
  };
  return { client: { auth } as unknown as AnySupabaseClient, auth };
}

describe("otp constants", () => {
  it("matches the Supabase Auth settings", () => {
    expect(OTP_LENGTH).toBe(6);
    expect(OTP_EXPIRY_SECONDS).toBe(600);
  });
});

describe("sendCode", () => {
  it("passes createUser as shouldCreateUser and sets no redirect", async () => {
    const { client, auth } = fakeClient();
    await sendCode(client, "a@b.co", { createUser: true });
    expect(auth.signInWithOtp).toHaveBeenCalledWith({ email: "a@b.co", options: { shouldCreateUser: true } });
    await sendCode(client, "a@b.co", { createUser: false });
    expect(auth.signInWithOtp).toHaveBeenLastCalledWith({ email: "a@b.co", options: { shouldCreateUser: false } });
    for (const [arg] of auth.signInWithOtp.mock.calls) {
      expect((arg as { options: object }).options).not.toHaveProperty("emailRedirectTo");
    }
  });
});

describe("verifyCode", () => {
  it("verifies with type email", async () => {
    const { client, auth } = fakeClient();
    await verifyCode(client, "a@b.co", "123456");
    expect(auth.verifyOtp).toHaveBeenCalledWith({ email: "a@b.co", token: "123456", type: "email" });
  });
});

describe("signOutEverywhere", () => {
  it("uses global scope", async () => {
    const { client, auth } = fakeClient();
    await signOutEverywhere(client);
    expect(auth.signOut).toHaveBeenCalledWith({ scope: "global" });
  });
});
