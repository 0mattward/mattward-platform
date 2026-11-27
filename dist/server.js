import { createServerClient } from "@supabase/ssr";
import { getCookieOptions } from "./cookies.js";
/**
 * User-scoped Supabase client for Server Components, Server Actions and Route Handlers.
 * Cookie writes that fail (Server Components cannot set cookies) are skipped silently;
 * middleware refreshes the session in that case.
 */
export function createAppServerClient({ url, key, cookieStore, cookieDomain, secure, schema }) {
    const cookieOptions = getCookieOptions({ cookieDomain, secure });
    return createServerClient(url, key, {
        cookieOptions,
        ...(schema ? { db: { schema } } : {}),
        cookies: {
            getAll() {
                return cookieStore.getAll();
            },
            setAll(cookiesToSet) {
                try {
                    // Options go through unchanged: @supabase/ssr already merges cookieOptions and emits
                    // host-only removal entries without a domain on purpose.
                    for (const { name, value, options } of cookiesToSet) {
                        cookieStore.set(name, value, options);
                    }
                }
                catch {
                    // Called from a Server Component, where cookies are read-only.
                }
            },
        },
    });
}
