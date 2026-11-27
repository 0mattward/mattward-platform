import { test } from "node:test";
import assert from "node:assert/strict";
import {
  REDACTED,
  buildAuthConfig,
  buildPostgrestConfig,
  diffConfig,
  formatDiffLines,
  redactAuthConfig,
  redactText,
} from "./auth-config.mjs";

const FAKE_SMTP = "FAKE-SMTP-SECRET-123";
const FAKE_TOKEN = "sbp_FAKE_TOKEN_456";
const TEMPLATE = "<html><body>{{ .Token }}</body></html>";

const EXPECTED_KEYS = [
  "site_url",
  "uri_allow_list",
  "mailer_otp_length",
  "mailer_otp_exp",
  "external_email_enabled",
  "mailer_autoconfirm",
  "disable_signup",
  "smtp_host",
  "smtp_port",
  "smtp_user",
  "smtp_pass",
  "smtp_admin_email",
  "smtp_sender_name",
  "mailer_subjects_confirmation",
  "mailer_subjects_magic_link",
  "mailer_templates_confirmation_content",
  "mailer_templates_magic_link_content",
  "rate_limit_email_sent",
];

test("buildAuthConfig has every intended key with the expected values", () => {
  const cfg = buildAuthConfig({ smtpPass: FAKE_SMTP, templateHtml: TEMPLATE });
  assert.deepEqual(Object.keys(cfg).sort(), [...EXPECTED_KEYS].sort());
  assert.equal(cfg.site_url, "https://mattward.app");
  assert.equal(
    cfg.uri_allow_list,
    "https://mattward.app/**,https://todaily.mattward.app/**,https://dynastyff.mattward.app/**,https://*-13mjward-3928.vercel.app/**",
  );
  assert.equal(cfg.mailer_otp_length, 6);
  assert.equal(cfg.mailer_otp_exp, 600);
  assert.equal(cfg.external_email_enabled, true);
  assert.equal(cfg.mailer_autoconfirm, false);
  assert.equal(cfg.disable_signup, false);
  assert.equal(cfg.smtp_host, "smtp.resend.com");
  assert.equal(cfg.smtp_port, "465");
  assert.equal(typeof cfg.smtp_port, "string");
  assert.equal(cfg.smtp_user, "resend");
  assert.equal(cfg.smtp_pass, FAKE_SMTP);
  assert.equal(cfg.smtp_admin_email, "login@mattward.app");
  assert.equal(cfg.smtp_sender_name, "mattward.app");
  assert.equal(cfg.mailer_subjects_confirmation, "Your mattward.app sign-in code");
  assert.equal(cfg.mailer_subjects_magic_link, "Your mattward.app sign-in code");
  assert.equal(cfg.mailer_templates_confirmation_content, TEMPLATE);
  assert.equal(cfg.mailer_templates_magic_link_content, TEMPLATE);
  assert.equal(cfg.rate_limit_email_sent, 60);
});

test("buildAuthConfig rejects a missing SMTP key and an empty template", () => {
  assert.throws(() => buildAuthConfig({ smtpPass: "", templateHtml: TEMPLATE }), /smtpPass/);
  assert.throws(() => buildAuthConfig({ smtpPass: FAKE_SMTP, templateHtml: "  " }), /templateHtml/);
});

test("buildPostgrestConfig exposes todaily alongside public and graphql_public", () => {
  assert.deepEqual(buildPostgrestConfig(), { db_schema: "public,graphql_public,todaily" });
});

test("redactAuthConfig replaces smtp_pass and leaves other keys alone", () => {
  const cfg = buildAuthConfig({ smtpPass: FAKE_SMTP, templateHtml: TEMPLATE });
  const redacted = redactAuthConfig(cfg);
  assert.equal(redacted.smtp_pass, REDACTED);
  assert.equal(redacted.smtp_host, cfg.smtp_host);
  assert.equal(JSON.stringify(redacted).includes(FAKE_SMTP), false);
  assert.equal(cfg.smtp_pass, FAKE_SMTP, "original object must not be mutated");
});

test("redactText removes every secret, including JSON-escaped forms", () => {
  const secret = 'pa"ss\\word';
  const body = JSON.stringify({ msg: `bad ${secret}`, raw: secret });
  const out = redactText(body, [secret, "", undefined]);
  assert.equal(out.includes("pa"), false);
  assert.equal(out.includes(REDACTED), true);
  assert.equal(redactText("plain", [""]), "plain");
});

test("diffConfig reports ok, DIFF and skip by key only", () => {
  const intended = { site_url: "https://mattward.app", mailer_otp_length: 6, external_email_enabled: true, smtp_pass: FAKE_SMTP };
  const actual = { site_url: "https://other.example", mailer_otp_length: "6", external_email_enabled: true };
  const results = diffConfig(intended, actual);
  assert.deepEqual(results, [
    { key: "site_url", status: "DIFF" },
    { key: "mailer_otp_length", status: "ok" },
    { key: "external_email_enabled", status: "ok" },
    { key: "smtp_pass", status: "skip" },
  ]);
});

test("diffConfig treats null and missing values as empty and not equal to a set value", () => {
  const results = diffConfig({ a: "x", b: "" }, { a: null });
  assert.deepEqual(results, [
    { key: "a", status: "DIFF" },
    { key: "b", status: "ok" },
  ]);
});

test("formatDiffLines prints key names only and never the secret", () => {
  const intended = buildAuthConfig({ smtpPass: FAKE_SMTP, templateHtml: TEMPLATE });
  const actual = { ...intended, smtp_pass: "something-else", site_url: `https://${FAKE_SMTP}.example` };
  const lines = formatDiffLines(diffConfig(intended, actual));
  assert.ok(lines.includes("DIFF site_url"));
  assert.ok(lines.includes("skip smtp_pass (write-only)"));
  assert.ok(lines.includes("ok smtp_host"));
  for (const line of lines) {
    assert.equal(line.includes(FAKE_SMTP), false, `line leaks secret: ${line}`);
    assert.equal(line.includes(TEMPLATE), false, `line leaks template: ${line}`);
  }
});

test("no output of the builders, redaction and diff contains the fake secrets", () => {
  const cfg = buildAuthConfig({ smtpPass: FAKE_SMTP, templateHtml: TEMPLATE });
  const outputs = [
    JSON.stringify(redactAuthConfig(cfg)),
    redactText(JSON.stringify(cfg), [FAKE_SMTP, FAKE_TOKEN]),
    ...formatDiffLines(diffConfig(cfg, { ...cfg, smtp_pass: FAKE_SMTP, mailer_otp_exp: 1 })),
  ];
  for (const out of outputs) {
    assert.equal(out.includes(FAKE_SMTP), false);
    assert.equal(out.includes(FAKE_TOKEN), false);
  }
});

test("list keys compare as trimmed sets", async () => {
  const { diffConfig } = await import("./auth-config.mjs");
  const r = diffConfig({ db_schema: "public,graphql_public,todaily" }, { db_schema: "todaily, public,graphql_public" });
  assert.equal(r[0].status, "ok");
});
