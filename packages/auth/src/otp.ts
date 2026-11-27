import type { SupabaseClient } from "@supabase/supabase-js";

/** Length of the email sign-in code. Must match the Supabase Auth setting. */
export const OTP_LENGTH = 6;
/** How long a sign-in code stays valid, in seconds (10 minutes). */
export const OTP_EXPIRY_SECONDS = 600;

/** Any Supabase client, whatever its Database generic. */
export type AnySupabaseClient = { auth: SupabaseClient["auth"] };

/**
 * Emails a sign-in code. Pass createUser false on sign-in forms so unknown emails are
 * not registered by accident.
 */
export function sendCode(client: AnySupabaseClient, email: string, { createUser }: { createUser: boolean }) {
  return client.auth.signInWithOtp({
    email,
    options: { shouldCreateUser: createUser },
  });
}

/** Verifies the code from the email. Codes only: no redirect or magic link. */
export function verifyCode(client: AnySupabaseClient, email: string, token: string) {
  return client.auth.verifyOtp({ email, token, type: "email" });
}

/** Signs the user out of every session, on every app that shares the cookie. */
export function signOutEverywhere(client: AnySupabaseClient) {
  return client.auth.signOut({ scope: "global" });
}
