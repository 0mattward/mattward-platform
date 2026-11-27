export interface AppBrowserClientOptions {
    url: string;
    key: string;
    cookieDomain?: string | undefined;
    secure: boolean;
    /** Postgres schema the app's tables live in, for example "todaily". */
    schema?: string;
}
/** Browser Supabase client that reads and writes the shared auth cookie. For client components only. */
export declare function createAppBrowserClient({ url, key, cookieDomain, secure, schema }: AppBrowserClientOptions): import("@supabase/supabase-js").SupabaseClient<any, string, string, any, any>;
