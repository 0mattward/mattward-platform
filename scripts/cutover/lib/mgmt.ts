import { required } from "./env";
import { clip, redact } from "./redact";
import type { Row } from "./types";

const API_BASE = "https://api.supabase.com/v1";
const PROJECT_REF = /^[a-z0-9]{20}$/;

/** Message for a failed Management API call: status and a redacted, shortened body. */
export function apiErrorMessage(status: number, body: string, token?: string): string {
  return `Management API request failed with HTTP ${status}: ${redact(clip(body), [token])}`;
}

/**
 * POST https://api.supabase.com/v1/projects/{ref}/database/query with the bearer token from the secrets file.
 * Retries only on HTTP 429 (the request was not executed), never on 5xx, because a write may already have run.
 */
export async function query(ref: string, sql: string): Promise<Row[]> {
  if (!PROJECT_REF.test(ref)) throw new Error("invalid project ref");
  const token = required("SUPABASE_ACCESS_TOKEN");
  const url = `${API_BASE}/projects/${ref}/database/query`;
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ query: sql }),
      signal: AbortSignal.timeout(120_000),
    });
    if (res.ok) {
      const body: unknown = await res.json();
      if (!Array.isArray(body)) throw new Error("Management API returned an unexpected response shape");
      return body as Row[];
    }
    if (res.status === 429 && attempt < 4) {
      await new Promise((resolve) => setTimeout(resolve, 1000 * attempt * attempt));
      continue;
    }
    throw new Error(apiErrorMessage(res.status, await res.text(), token));
  }
}
