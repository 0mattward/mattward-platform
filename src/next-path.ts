export const DEFAULT_ALLOWED_HOSTS: readonly string[] = ["mattward.app"];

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

const CONTROL_CHARS = /[\x00-\x1f\x7f]/;

/** Normalizes the configured hosts. Invalid entries are dropped rather than matched loosely. */
export function normalizeAllowedHosts(hosts: readonly string[]): string[] {
  const out: string[] = [];
  for (const raw of hosts) {
    const host = raw.trim().toLowerCase().replace(/^\.+/, "");
    if (host.length === 0 || host.endsWith(".")) continue;
    out.push(host);
  }
  return out;
}

/**
 * Returns `next` if it is a safe redirect target, otherwise "/".
 *
 * Allowed: same-origin paths ("/x", "/x?y=//z") and absolute https URLs on an allowed host
 * or one of its subdomains (no userinfo, no port other than 443). With allowHttpForDev, http
 * URLs on an allowed host are also accepted on any port.
 * Everything else returns "/": protocol-relative "//host", backslashes, control characters,
 * leading whitespace, other schemes, and look-alike hosts such as "mattward.app.evil.com".
 */
export function safeNextPath(
  next: unknown,
  { allowedHosts = DEFAULT_ALLOWED_HOSTS, allowHttpForDev = false }: SafeNextPathOptions = {},
): string {
  if (typeof next !== "string" || next.length === 0) return "/";
  if (CONTROL_CHARS.test(next)) return "/";
  if (/^\s/.test(next)) return "/";
  if (next.includes("\\")) return "/";

  if (next.startsWith("/")) {
    return next.startsWith("//") ? "/" : next;
  }

  let url: URL;
  try {
    url = new URL(next);
  } catch {
    return "/";
  }

  if (url.username !== "" || url.password !== "") return "/";

  if (url.protocol === "https:") {
    if (url.port !== "" && url.port !== "443") return "/";
  } else if (url.protocol === "http:" && allowHttpForDev) {
    // Any port is accepted below, but only for an allowed host.
  } else {
    return "/";
  }

  const hostname = url.hostname.toLowerCase();
  const allowed = normalizeAllowedHosts(allowedHosts).some(
    (h) => hostname === h || hostname.endsWith(`.${h}`),
  );
  return allowed ? url.href : "/";
}
