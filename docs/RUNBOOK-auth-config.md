# Runbook: production auth configuration

`scripts/configure-auth.sh` configures a hosted Supabase project's auth settings (code-only email sign-in, SMTP through Resend, redirect allow-list) and exposes the `todaily` schema through the Data API. It then reads both settings back and compares them with the intended values.

## Prerequisites

- Git Bash, `curl`, and `node` on the PATH. `jq` is not needed.
- `.secrets/cutover.env` next to the script's repo (default `<repo>/.secrets/cutover.env`; from a worktree pass `CUTOVER_ENV=/c/Users/mattward/Code/mattward-platform/.secrets/cutover.env`) (gitignored). It must define `SUPABASE_ACCESS_TOKEN` and `RESEND_SMTP_KEY`, both non-empty.
- The email template `supabase/templates/code.html` exists in the repo (created by another task).

## Usage

```bash
# Print the request bodies with smtp_pass redacted. No network calls.
scripts/configure-auth.sh <project-ref> --dry-run

# Apply to the hosted project, then verify.
scripts/configure-auth.sh <project-ref>
```

Environment overrides, used for testing only:

- `CUTOVER_ENV`: path to a different secrets file.
- `TEMPLATE_PATH`: path to a different email template.

The script exits 0 when every key matches. It prints one line per key:

- `ok <key>`: the API returned the intended value.
- `DIFF <key>`: the API returned a different value. Only the key name is printed.
- `skip smtp_pass (write-only)`: the API does not return the SMTP password, so it is not compared.

Values are never printed. HTTP errors print the status code and the response body with the token and SMTP key removed.

## What is sent

`PATCH /v1/projects/{ref}/config/auth` with the values in `scripts/lib/auth-config.mjs` (`buildAuthConfig`). Then `PATCH /v1/projects/{ref}/postgrest` with `{"db_schema": "public,graphql_public,todaily"}`. Then `GET` on both endpoints for verification.

Field types, from the Management API schema (`https://api.supabase.com/api/v1-json`):

- `smtp_port` is a string, so `"465"` is sent as a string.
- `mailer_otp_length` (6 to 10), `mailer_otp_exp`, and `rate_limit_email_sent` are integers.
- `external_email_enabled`, `mailer_autoconfirm`, and `disable_signup` are booleans.
- `uri_allow_list` is one comma-separated string.

The request bodies and the bearer token are written only to a private temp directory under `.secrets/` (umask 077; on Windows privacy relies on the folder ACL), which is deleted on exit. The token goes to curl through a config file, not the command line.

## Tests

The helper module has unit tests. They use only fake values.

```bash
node --test scripts/lib/
```

## Lint

```bash
MSYS_NO_PATHCONV=1 docker run --rm -v "C:/Users/mattward/Code/mattward-platform-wt/auth-config:/mnt" koalaman/shellcheck:stable /mnt/scripts/configure-auth.sh
```

Change the volume path to match the checkout you are linting.
