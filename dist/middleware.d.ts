import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server.js";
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
export declare function updateSession(request: NextRequest, options: UpdateSessionOptions): Promise<UpdateSessionResult>;
