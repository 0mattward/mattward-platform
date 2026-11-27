export interface AuthEnvVars {
  /** Supabase project URL. */
  url: string;
  /** Supabase publishable (anon) key. */
  key: string;
  /** Cookie domain such as ".mattward.app", or undefined for host-only cookies. */
  cookieDomain: string | undefined;
}

export interface AuthEnvNames {
  urlVar?: string;
  keyVar?: string;
}

/**
 * Reads and validates the Supabase settings from an environment object such as process.env.
 * Throws an Error naming the missing or invalid variable.
 */
export function readAuthEnv(
  env: Record<string, string | undefined>,
  { urlVar = "SUPABASE_URL", keyVar = "SUPABASE_ANON_KEY" }: AuthEnvNames = {},
): AuthEnvVars {
  const url = env[urlVar];
  if (!url) throw new Error(`Missing required environment variable ${urlVar}`);

  const key = env[keyVar];
  if (!key) throw new Error(`Missing required environment variable ${keyVar}`);

  const rawCookieDomain = env.COOKIE_DOMAIN;
  if (rawCookieDomain !== undefined && rawCookieDomain !== "" && !rawCookieDomain.startsWith(".")) {
    throw new Error(`COOKIE_DOMAIN must start with "." (for example ".mattward.app"), got "${rawCookieDomain}"`);
  }

  return {
    url,
    key,
    cookieDomain: rawCookieDomain ? rawCookieDomain : undefined,
  };
}
