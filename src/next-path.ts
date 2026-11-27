export const DEFAULT_ALLOWED_HOSTS: readonly string[] = ["mattward.app"];

export interface SafeNextPathOptions {
  /** Hosts allowed for absolute https URLs, including their subdomains. */
  allowedHosts?: readonly string[];
}

const CONTROL_CHARS = /[\x00-\x1f\x7f]/;

/**
 * Returns `next` if it is a safe redirect target, otherwise "/".
 *
 * Allowed: same-origin paths ("/x", "/x?y=//z") and absolute https URLs on an allowed host
 * or one of its subdomains (no userinfo, no port other than 443).
 * Everything else returns "/": protocol-relative "//host", backslashes, control characters,
 * leading whitespace, non-https schemes, and look-alike hosts such as "mattward.app.evil.com".
 */
export function safeNextPath(next: unknown, { allowedHosts = DEFAULT_ALLOWED_HOSTS }: SafeNextPathOptions = {}): string {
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

  if (url.protocol !== "https:") return "/";
  if (url.username !== "" || url.password !== "") return "/";
  if (url.port !== "" && url.port !== "443") return "/";

  const hostname = url.hostname.toLowerCase();
  const allowed = allowedHosts.some((host) => {
    const h = host.toLowerCase();
    return hostname === h || hostname.endsWith(`.${h}`);
  });
  return allowed ? url.href : "/";
}
