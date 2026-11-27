export declare const DEFAULT_ALLOWED_HOSTS: readonly string[];
export interface SafeNextPathOptions {
    /**
     * Hosts allowed for absolute URLs, including their subdomains. Entries are trimmed,
     * lowercased and stripped of a leading dot. Empty entries and entries ending in a dot
     * are dropped, so they never match (fails closed).
     */
    allowedHosts?: readonly string[];
    /**
     * Development only (local *.mattward.test rehearsal). Also accepts plain http: on any port,
     * but only for hosts matching allowedHosts. Default false.
     */
    allowHttpForDev?: boolean;
}
/** Normalizes the configured hosts. Invalid entries are dropped rather than matched loosely. */
export declare function normalizeAllowedHosts(hosts: readonly string[]): string[];
/**
 * Returns `next` if it is a safe redirect target, otherwise "/".
 *
 * Allowed: same-origin paths ("/x", "/x?y=//z") and absolute https URLs on an allowed host
 * or one of its subdomains (no userinfo, no port other than 443). With allowHttpForDev, http
 * URLs on an allowed host are also accepted on any port.
 * Everything else returns "/": protocol-relative "//host", backslashes, control characters,
 * leading whitespace, other schemes, and look-alike hosts such as "mattward.app.evil.com".
 */
export declare function safeNextPath(next: unknown, { allowedHosts, allowHttpForDev }?: SafeNextPathOptions): string;
