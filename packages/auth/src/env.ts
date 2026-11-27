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
  cookieDomainVar?: string;
}

/** A cookie domain: a leading dot, then at least two labels, for example ".mattward.app". */
const COOKIE_DOMAIN_PATTERN = /^\.[a-z0-9-]+(\.[a-z0-9-]+)+$/i;

/**
 * Reads and validates the Supabase settings from an environment object such as process.env.
 * Throws an Error naming the missing or invalid variable. A COOKIE_DOMAIN that is empty or
 * whitespace counts as unset.
 */
export function readAuthEnv(
  env: Record<string, string | undefined>,
  {
    urlVar = "SUPABASE_URL",
    keyVar = "SUPABASE_ANON_KEY",
    cookieDomainVar = "COOKIE_DOMAIN",
  }: AuthEnvNames = {},
): AuthEnvVars {
  const url = env[urlVar];
  if (!url) throw new Error(`Missing required environment variable ${urlVar}`);

  const key = env[keyVar];
  if (!key) throw new Error(`Missing required environment variable ${keyVar}`);

  const cookieDomain = (env[cookieDomainVar] ?? "").trim();
  if (cookieDomain !== "" && !COOKIE_DOMAIN_PATTERN.test(cookieDomain)) {
    throw new Error(
      `${cookieDomainVar} must look like ".mattward.app" (a leading dot and at least two labels), got "${cookieDomain}"`,
    );
  }

  return {
    url,
    key,
    cookieDomain: cookieDomain === "" ? undefined : cookieDomain,
  };
}

/**
 * Returns the cookie domain to use for a request, or undefined for a host-only cookie.
 * The domain applies only when the request host is the cookie domain's bare name
 * ("mattward.app" for ".mattward.app") or one of its subdomains. Use it on Vercel preview
 * deployments (*.vercel.app), where the shared domain must not be set.
 */
export function cookieDomainForHost(host: string, cookieDomain: string | undefined): string | undefined {
  if (!cookieDomain || !COOKIE_DOMAIN_PATTERN.test(cookieDomain.trim())) return undefined;
  const bare = cookieDomain.slice(1).toLowerCase();
  const name = host.trim().toLowerCase().replace(/:\d+$/, "");
  if (name === bare || name.endsWith(`.${bare}`)) return cookieDomain;
  return undefined;
}
