import { createServerClient } from "@supabase/ssr";
import type { User } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { getCookieOptions } from "./cookies.js";

export interface UpdateSessionOptions {
  url: string;
  key: string;
  cookieDomain?: string | undefined;
  secure: boolean;
}

export interface UpdateSessionResult {
  /** Response to return from middleware, carrying any refreshed auth cookies. */
  response: NextResponse;
  /** The signed-in user, or null. */
  user: User | null;
}

/**
 * Refreshes the Supabase session for a request. Call from middleware.ts; the app decides
 * redirects from the returned user.
 */
export async function updateSession(request: NextRequest, options: UpdateSessionOptions): Promise<UpdateSessionResult> {
  const { url, key, cookieDomain, secure } = options;
  const cookieOptions = getCookieOptions({ cookieDomain, secure });
  let response = NextResponse.next({ request });

  const supabase = createServerClient(url, key, {
    cookieOptions,
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options: cookieOpts } of cookiesToSet) {
          response.cookies.set(name, value, { ...cookieOpts, ...cookieOptions });
        }
      },
    },
  });

  // Nothing may run between createServerClient and getUser().
  const { data } = await supabase.auth.getUser();
  return { response, user: data.user ?? null };
}
