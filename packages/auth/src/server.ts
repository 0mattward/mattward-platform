import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { getCookieOptions } from "./cookies.js";

/**
 * The cookie store the app passes in, for example `await cookies()` from next/headers.
 * This package never imports next/headers, so the same code works on Next 15 and 16.
 */
export interface AppCookieStore {
  getAll(): { name: string; value: string }[];
  set(name: string, value: string, options?: CookieOptions): void;
}

export interface AppServerClientOptions {
  url: string;
  key: string;
  cookieStore: AppCookieStore;
  cookieDomain?: string | undefined;
  secure: boolean;
  /** Postgres schema the app's tables live in, for example "todaily". */
  schema?: string;
}

/**
 * User-scoped Supabase client for Server Components, Server Actions and Route Handlers.
 * Cookie writes that fail (Server Components cannot set cookies) are skipped silently;
 * middleware refreshes the session in that case.
 */
export function createAppServerClient({ url, key, cookieStore, cookieDomain, secure, schema }: AppServerClientOptions) {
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
        } catch {
          // Called from a Server Component, where cookies are read-only.
        }
      },
    },
  });
}
