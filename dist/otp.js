/** Length of the email sign-in code. Must match the Supabase Auth setting. */
export const OTP_LENGTH = 6;
/** How long a sign-in code stays valid, in seconds (10 minutes). */
export const OTP_EXPIRY_SECONDS = 600;
/**
 * Emails a sign-in code. Pass createUser false on sign-in forms so unknown emails are
 * not registered by accident.
 */
export function sendCode(client, email, { createUser }) {
    return client.auth.signInWithOtp({
        email,
        options: { shouldCreateUser: createUser },
    });
}
/** Verifies the code from the email. Codes only: no redirect or magic link. */
export function verifyCode(client, email, token) {
    return client.auth.verifyOtp({ email, token, type: "email" });
}
/** Signs the user out of every session, on every app that shares the cookie. */
export function signOutEverywhere(client) {
    return client.auth.signOut({ scope: "global" });
}
