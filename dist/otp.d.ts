import type { SupabaseClient } from "@supabase/supabase-js";
/** Length of the email sign-in code. Must match the Supabase Auth setting. */
export declare const OTP_LENGTH = 6;
/** How long a sign-in code stays valid, in seconds (10 minutes). */
export declare const OTP_EXPIRY_SECONDS = 600;
/** Any Supabase client, whatever its Database generic. */
export type AnySupabaseClient = SupabaseClient<any, any, any>;
/**
 * Emails a sign-in code. Pass createUser false on sign-in forms so unknown emails are
 * not registered by accident.
 */
export declare function sendCode(client: AnySupabaseClient, email: string, { createUser }: {
    createUser: boolean;
}): Promise<import("@supabase/auth-js").AuthOtpResponse>;
/** Verifies the code from the email. Codes only: no redirect or magic link. */
export declare function verifyCode(client: AnySupabaseClient, email: string, token: string): Promise<import("@supabase/auth-js").AuthResponse>;
/** Signs the user out of every session, on every app that shares the cookie. */
export declare function signOutEverywhere(client: AnySupabaseClient): Promise<{
    error: import("@supabase/auth-js").AuthError | null;
}>;
