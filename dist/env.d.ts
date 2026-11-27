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
/**
 * Reads and validates the Supabase settings from an environment object such as process.env.
 * Throws an Error naming the missing or invalid variable. A COOKIE_DOMAIN that is empty or
 * whitespace counts as unset.
 */
export declare function readAuthEnv(env: Record<string, string | undefined>, { urlVar, keyVar, cookieDomainVar, }?: AuthEnvNames): AuthEnvVars;
/**
 * Returns the cookie domain to use for a request, or undefined for a host-only cookie.
 * The domain applies only when the request host is the cookie domain's bare name
 * ("mattward.app" for ".mattward.app") or one of its subdomains. Use it on Vercel preview
 * deployments (*.vercel.app), where the shared domain must not be set.
 */
export declare function cookieDomainForHost(host: string, cookieDomain: string | undefined): string | undefined;
