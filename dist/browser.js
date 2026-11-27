import { createBrowserClient } from "@supabase/ssr";
import { getCookieOptions } from "./cookies.js";
/** Browser Supabase client that reads and writes the shared auth cookie. For client components only. */
export function createAppBrowserClient({ url, key, cookieDomain, secure, schema }) {
    return createBrowserClient(url, key, {
        cookieOptions: getCookieOptions({ cookieDomain, secure }),
        ...(schema ? { db: { schema } } : {}),
    });
}
