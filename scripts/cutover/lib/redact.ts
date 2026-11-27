const EMAIL = /[^\s@"]+@[^\s@"]+/g;
const BEARER = /Bearer\s+[^\s"]+/gi;
const ACCESS_TOKEN = /sbp_[A-Za-z0-9_-]+/g;
// Phone-like runs: at least ten digits, optionally separated by spaces, dots, dashes, brackets or a leading plus.
const PHONE = /\+?\d(?:[\s().-]?\d){9,}/g;

/**
 * Removes anything that may identify a person or authenticate a request from text that is about to be printed:
 * the given secret values, bearer tokens, Supabase access tokens, email-looking strings and phone-like numbers.
 */
export function redact(text: string, secrets: ReadonlyArray<string | undefined> = []): string {
  let out = text;
  for (const secret of secrets) {
    if (secret && secret.length >= 8) out = out.split(secret).join("[redacted]");
  }
  return out
    .replace(BEARER, "Bearer [redacted]")
    .replace(ACCESS_TOKEN, "[redacted]")
    .replace(EMAIL, "[email]")
    .replace(PHONE, "[number]");
}

export function clip(text: string, max = 300): string {
  return text.length > max ? `${text.slice(0, max)}...` : text;
}
