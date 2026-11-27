import { createBrowserClient } from "@supabase/ssr";
import { getCookieOptions } from "./cookies.js";

export interface AppBrowserClientOptions {
  url: string;
  key: string;
  cookieDomain?: string | undefined;
  secure: boolean;
  /** Postgres schema the app's tables live in, for example "todaily". */
  schema?: string;
}

/** Browser Supabase client that reads and writes the shared auth cookie. For client components only. */
export function createAppBrowserClient({ url, key, cookieDomain, secure, schema }: AppBrowserClientOptions) {
  return createBrowserClient(url, key, {
    cookieOptions: getCookieOptions({ cookieDomain, secure }),
    ...(schema ? { db: { schema } } : {}),
  });
}
