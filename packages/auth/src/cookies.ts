/**
 * Cookie options shared by every mattward.app app. The auth cookie is written with
 * Domain=.mattward.app in production so one sign-in works on every app. Locally
 * COOKIE_DOMAIN is unset and the cookie stays host-only.
 */
export interface AuthCookieOptions {
  domain: string | undefined;
  path: "/";
  sameSite: "lax";
  secure: boolean;
}

export interface CookieOptionsInput {
  /** Value of COOKIE_DOMAIN, for example ".mattward.app". Empty or undefined means host-only. */
  cookieDomain?: string | undefined;
  /** True when the app is served over https. */
  secure: boolean;
}

/**
 * Returns the options for the Supabase auth cookies. httpOnly is deliberately not set:
 * the browser client reads the session cookie.
 */
export function getCookieOptions({ cookieDomain, secure }: CookieOptionsInput): AuthCookieOptions {
  return {
    domain: cookieDomain || undefined,
    path: "/",
    sameSite: "lax",
    secure,
  };
}
