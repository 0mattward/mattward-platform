import { type CookieOptions } from "@supabase/ssr";
/**
 * The cookie store the app passes in, for example `await cookies()` from next/headers.
 * This package never imports next/headers, so the same code works on Next 15 and 16.
 */
export interface AppCookieStore {
    getAll(): {
        name: string;
        value: string;
    }[];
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
export declare function createAppServerClient({ url, key, cookieStore, cookieDomain, secure, schema }: AppServerClientOptions): import("@supabase/supabase-js").SupabaseClient<any, string, string, any, any>;
