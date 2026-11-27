import { createServerClient, type CookieOptions } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server.js";
import { getCookieOptions } from "./cookies.js";

/** Verified JWT claims, as returned by supabase.auth.getClaims(). */
export type AuthClaims = NonNullable<Awaited<ReturnType<SupabaseClient["auth"]["getClaims"]>>["data"]>["claims"];

export interface UpdateSessionOptions {
  url: string;
  key: string;
  cookieDomain?: string | undefined;
  /** True when the app is served over https (derive it from the app URL, do not hard-code it). */
  secure: boolean;
}

export interface UpdateSessionResult {
  /** Response to return from middleware, carrying any refreshed auth cookies and cache headers. */
  response: NextResponse;
  /** Verified JWT claims of the signed-in user, or null when nobody is signed in. */
  claims: AuthClaims | null;
  /**
   * Copies the refreshed auth cookies and the no-cache headers from `response` onto `target`.
   * Use it when middleware must answer with a different response, such as a redirect or a
   * JSON 401, so the session refresh is not lost.
   */
  applySession(target: NextResponse): NextResponse;
}

/**
 * Refreshes the Supabase session for a request. Call from middleware.ts; the app decides
 * redirects from the returned claims.
 */
export async function updateSession(request: NextRequest, options: UpdateSessionOptions): Promise<UpdateSessionResult> {
  const { url, key, cookieDomain, secure } = options;
  const cookieOptions = getCookieOptions({ cookieDomain, secure });

  // Every cookie write and cache header seen so far. The server client delivers the cache
  // headers only with the first write, so they must be kept across later setAll calls.
  const cookieWrites: { name: string; value: string; options: CookieOptions }[] = [];
  const cacheHeaders: Record<string, string> = {};
  let response = NextResponse.next({ request });

  const supabase = createServerClient(url, key, {
    cookieOptions,
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        for (const { name, value, options: cookieOpts } of cookiesToSet) {
          request.cookies.set(name, value);
          cookieWrites.push({ name, value, options: cookieOpts });
        }
        Object.assign(cacheHeaders, headers);

        // Rebuild the response so downstream code sees the refreshed cookies in the request.
        response = NextResponse.next({ request });
        for (const { name, value, options: cookieOpts } of cookieWrites) {
          response.cookies.set(name, value, cookieOpts);
        }
        for (const [headerName, headerValue] of Object.entries(cacheHeaders)) {
          response.headers.set(headerName, headerValue);
        }
      },
    },
  });

  // getClaims() is the current recommended check. With asymmetric signing keys it verifies the
  // JWT locally against cached JWKS, so no Auth round trip per request (getUser() always makes
  // one). It still refreshes an expired session through setAll. Symmetric (HS256) projects fall
  // back to getUser() inside the library. Nothing may run between createServerClient and getClaims().
  // A non-auth error (malformed cookie, key import failure) is treated as signed out rather than a 500.
  let claims: AuthClaims | null = null;
  try {
    const { data } = await supabase.auth.getClaims();
    claims = data?.claims ?? null;
  } catch {
    claims = null;
  }

  const applySession = (target: NextResponse): NextResponse => {
    for (const cookie of response.cookies.getAll()) {
      target.cookies.set(cookie);
    }
    for (const [headerName, headerValue] of Object.entries(cacheHeaders)) {
      target.headers.set(headerName, headerValue);
    }
    return target;
  };

  return { response, claims, applySession };
}
