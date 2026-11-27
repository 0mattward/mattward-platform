import { createServerClient } from "@supabase/ssr";
import { NextResponse } from "next/server.js";
import { getCookieOptions } from "./cookies.js";
/**
 * Refreshes the Supabase session for a request. Call from middleware.ts; the app decides
 * redirects from the returned claims.
 */
export async function updateSession(request, options) {
    const { url, key, cookieDomain, secure } = options;
    const cookieOptions = getCookieOptions({ cookieDomain, secure });
    // Every cookie write and cache header seen so far. The server client delivers the cache
    // headers only with the first write, so they must be kept across later setAll calls.
    const cookieWrites = [];
    const cacheHeaders = {};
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
    let claims = null;
    try {
        const { data } = await supabase.auth.getClaims();
        claims = data?.claims ?? null;
    }
    catch {
        claims = null;
    }
    const applySession = (target) => {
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
