/**
 * Returns the options for the Supabase auth cookies. httpOnly is deliberately not set:
 * the browser client reads the session cookie.
 */
export function getCookieOptions({ cookieDomain, secure }) {
    return {
        domain: cookieDomain || undefined,
        path: "/",
        sameSite: "lax",
        secure,
    };
}
