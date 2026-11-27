// Auth and PostgREST configuration for the hosted mattward.app Supabase project.
// Pure builders, redaction and diff helpers live here so they can be unit tested.
// The CLI at the bottom is called by scripts/configure-auth.sh. Secrets are read
// from environment variables only and are never printed by this module.

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const REDACTED = "***REDACTED***";
export const SITE_URL = "https://mattward.app";
export const URI_ALLOW_LIST = [
  "https://mattward.app/**",
  "https://todaily.mattward.app/**",
  "https://dynastyff.mattward.app/**",
  "https://*-13mjward-3928.vercel.app/**",
].join(",");
export const SMTP_HOST = "smtp.resend.com";
// The Management API types smtp_port as a string (see UpdateAuthConfigBody in
// https://api.supabase.com/api/v1-json), so it is sent as "465".
export const SMTP_PORT = "465";
export const SMTP_USER = "resend";
export const SMTP_ADMIN_EMAIL = "login@mattward.app";
export const SMTP_SENDER_NAME = "mattward.app";
export const EMAIL_SUBJECT = "Your mattward.app sign-in code";
export const POSTGREST_DB_SCHEMA = "public,graphql_public,todaily";
// Key that the API does not return in readable form; never compared.
export const WRITE_ONLY_KEYS = ["smtp_pass"];

/**
 * Builds the PATCH body for /v1/projects/{ref}/config/auth.
 * @param {{ smtpPass: string, templateHtml: string }} input
 */
export function buildAuthConfig({ smtpPass, templateHtml }) {
  if (typeof smtpPass !== "string" || smtpPass.length === 0) {
    throw new Error("smtpPass is required (RESEND_SMTP_KEY)");
  }
  if (typeof templateHtml !== "string" || templateHtml.trim().length === 0) {
    throw new Error("templateHtml is empty");
  }
  return {
    site_url: SITE_URL,
    uri_allow_list: URI_ALLOW_LIST,
    mailer_otp_length: 6,
    mailer_otp_exp: 600,
    external_email_enabled: true,
    mailer_autoconfirm: false,
    disable_signup: false,
    smtp_host: SMTP_HOST,
    smtp_port: SMTP_PORT,
    smtp_user: SMTP_USER,
    smtp_pass: smtpPass,
    smtp_admin_email: SMTP_ADMIN_EMAIL,
    smtp_sender_name: SMTP_SENDER_NAME,
    mailer_subjects_confirmation: EMAIL_SUBJECT,
    mailer_subjects_magic_link: EMAIL_SUBJECT,
    mailer_templates_confirmation_content: templateHtml,
    mailer_templates_magic_link_content: templateHtml,
    rate_limit_email_sent: 60,
  };
}

/** Builds the PATCH body for /v1/projects/{ref}/postgrest. */
export function buildPostgrestConfig() {
  return { db_schema: POSTGREST_DB_SCHEMA };
}

/** Returns a copy of an auth config with smtp_pass replaced by REDACTED. */
export function redactAuthConfig(config) {
  return { ...config, smtp_pass: REDACTED };
}

/**
 * Replaces every occurrence of each secret in text, including the form a secret
 * takes when it is JSON-escaped. Empty secrets are ignored.
 * @param {string} text
 * @param {string[]} secrets
 */
export function redactText(text, secrets) {
  let out = String(text);
  for (const secret of secrets) {
    if (typeof secret !== "string" || secret.length === 0) continue;
    out = out.replaceAll(secret, REDACTED);
    const escaped = JSON.stringify(secret).slice(1, -1);
    if (escaped !== secret && escaped.length > 0) {
      out = out.replaceAll(escaped, REDACTED);
    }
  }
  return out;
}

/** Normalizes API values so numbers, booleans and strings compare as text. */
export function normalizeValue(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "boolean" || typeof value === "number") return String(value);
  if (typeof value === "string") return value;
  return JSON.stringify(value);
}

/**
 * Compares intended values with the values returned by the API.
 * Returns key names and statuses only, never values.
 * @param {Record<string, unknown>} intended
 * @param {Record<string, unknown>} actual
 * @returns {{ key: string, status: "ok" | "DIFF" | "skip" }[]}
 */
const LIST_KEYS = ["db_schema", "uri_allow_list"];

function normalizeList(value) {
  return normalizeValue(value).split(",").map((s) => s.trim()).filter(Boolean).sort().join(",");
}

export function diffConfig(intended, actual) {
  return Object.keys(intended).map((key) => {
    if (WRITE_ONLY_KEYS.includes(key)) return { key, status: "skip" };
    const norm = LIST_KEYS.includes(key) ? normalizeList : normalizeValue;
    const same = norm(intended[key]) === norm(actual?.[key]);
    return { key, status: same ? "ok" : "DIFF" };
  });
}

/** Formats diff results as printable lines that contain key names only. */
export function formatDiffLines(results) {
  return results.map(({ key, status }) => {
    if (status === "skip") return `skip ${key} (write-only)`;
    return `${status === "ok" ? "ok" : "DIFF"} ${key}`;
  });
}

function requireEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

function readTemplate() {
  const path = requireEnv("TEMPLATE_PATH");
  return readFileSync(path, "utf8");
}

function readStdin() {
  return readFileSync(0, "utf8");
}

const MAX_ERROR_CHARS = 2000;

function runCli(argv) {
  const [command, ...rest] = argv;
  switch (command) {
    case "build-auth": {
      const config = buildAuthConfig({
        smtpPass: requireEnv("RESEND_SMTP_KEY"),
        templateHtml: readTemplate(),
      });
      const out = rest.includes("--redact") ? redactAuthConfig(config) : config;
      process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
      return 0;
    }
    case "build-postgrest": {
      process.stdout.write(`${JSON.stringify(buildPostgrestConfig(), null, 2)}\n`);
      return 0;
    }
    case "redact": {
      const secrets = [process.env.SUPABASE_ACCESS_TOKEN, process.env.RESEND_SMTP_KEY];
      const text = redactText(readStdin(), secrets);
      process.stdout.write(text.slice(0, MAX_ERROR_CHARS));
      process.stdout.write("\n");
      return 0;
    }
    case "verify": {
      const [kind, actualPath] = rest;
      if (!actualPath) throw new Error("usage: verify <auth|postgrest> <response.json>");
      let actual;
      try {
        actual = JSON.parse(readFileSync(actualPath, "utf8"));
      } catch {
        throw new Error(`${kind} response is not JSON`);
      }
      let intended;
      if (kind === "auth") {
        intended = buildAuthConfig({
          smtpPass: requireEnv("RESEND_SMTP_KEY"),
          templateHtml: readTemplate(),
        });
      } else if (kind === "postgrest") {
        intended = buildPostgrestConfig();
      } else {
        throw new Error(`unknown verify target: ${kind}`);
      }
      const results = diffConfig(intended, actual);
      for (const line of formatDiffLines(results)) process.stdout.write(`${line}\n`);
      return results.some((r) => r.status === "DIFF") ? 1 : 0;
    }
    default:
      throw new Error(
        "usage: auth-config.mjs <build-auth [--redact]|build-postgrest|redact|verify auth|postgrest <file>>",
      );
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = runCli(process.argv.slice(2));
  } catch (err) {
    // Error messages name variables or files only, never values.
    process.stderr.write(`error: ${err.message}\n`);
    process.exitCode = 1;
  }
}
