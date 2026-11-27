#!/usr/bin/env bash
# Configures auth and the exposed API schemas of a hosted Supabase project through
# the Management API, then verifies the result. Secrets are never printed.
#
# usage: scripts/configure-auth.sh <project-ref> [--dry-run]
#
# Environment:
#   CUTOVER_ENV    secrets file (default: <repo>/.secrets/cutover.env)
#   TEMPLATE_PATH  email template (default: <repo>/supabase/templates/code.html)
set -euo pipefail

usage() {
  echo "usage: $0 <project-ref> [--dry-run]" >&2
  exit 2
}

die() {
  echo "error: $*" >&2
  exit 1
}

REF=""
DRY_RUN=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=1 ;;
    -h | --help) usage ;;
    -*) usage ;;
    *)
      [ -z "$REF" ] || usage
      REF="$arg"
      ;;
  esac
done
[ -n "$REF" ] || usage
[[ "$REF" =~ ^[a-z0-9]+$ ]] || die "project ref must be lowercase alphanumeric"

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
LIB="$SCRIPT_DIR/lib/auth-config.mjs"
CUTOVER_ENV="${CUTOVER_ENV:-$ROOT/.secrets/cutover.env}"
TEMPLATE_PATH="${TEMPLATE_PATH:-$ROOT/supabase/templates/code.html}"
API_BASE="https://api.supabase.com/v1/projects/$REF"

# Node and curl on Windows need native paths (C:/...), not Git Bash paths (/c/...).
native() {
  if command -v cygpath >/dev/null 2>&1; then
    cygpath -m "$1"
  else
    printf '%s' "$1"
  fi
}

[ -f "$CUTOVER_ENV" ] || die "secrets file not found: $CUTOVER_ENV"
set -a
# shellcheck disable=SC1090
. "$CUTOVER_ENV"
set +a

for var in SUPABASE_ACCESS_TOKEN RESEND_SMTP_KEY; do
  if [ -z "${!var:-}" ]; then
    die "required variable $var is empty or unset"
  fi
done
[[ "$SUPABASE_ACCESS_TOKEN" =~ ^[A-Za-z0-9_.-]+$ ]] || die "SUPABASE_ACCESS_TOKEN has unexpected characters"

command -v node >/dev/null 2>&1 || die "node is required"
command -v curl >/dev/null 2>&1 || die "curl is required"
[ -f "$LIB" ] || die "missing helper: $LIB"
[ -f "$TEMPLATE_PATH" ] || die "email template not found: $TEMPLATE_PATH (created by another task; set TEMPLATE_PATH to override)"

TEMPLATE_NATIVE="$(native "$TEMPLATE_PATH")"
export TEMPLATE_PATH="$TEMPLATE_NATIVE"

if [ "$DRY_RUN" -eq 1 ]; then
  echo "# PATCH $API_BASE/config/auth (dry run, smtp_pass redacted)"
  node "$(native "$LIB")" build-auth --redact
  echo "# PATCH $API_BASE/postgrest (dry run)"
  node "$(native "$LIB")" build-postgrest
  exit 0
fi

umask 077
PRIV="$(mktemp -d "$(dirname "$CUTOVER_ENV")/tmp.XXXXXX")"
trap 'rm -rf "$PRIV"' EXIT

# Sends one request. The bearer token goes into a private curl config file
# (mode 600 in a 700 directory), so it never appears in the process list.
# Body and response are files in $PRIV. Prints nothing secret on failure.
api() {
  local method="$1" path="$2" body="$3" out="$4" conf="$PRIV/curl.conf" status
  {
    printf 'url = "%s%s"\n' "$API_BASE" "$path"
    printf 'request = "%s"\n' "$method"
    printf 'header = "Authorization: Bearer %s"\n' "$SUPABASE_ACCESS_TOKEN"
    printf 'header = "Accept: application/json"\n'
    if [ -n "$body" ]; then
      printf 'header = "Content-Type: application/json"\n'
      printf 'data-binary = "@%s"\n' "$(native "$body")"
    fi
  } > "$conf"

  status="$(curl --config "$(native "$conf")" -sS -o "$out" -w '%{http_code}')" \
    || die "$method $path: no HTTP response"
  case "$status" in
    2??) echo "ok $method $path (HTTP $status)"; return 0 ;;
  esac
  echo "error: $method $path failed with HTTP $status" >&2
  node "$(native "$LIB")" redact < "$out" >&2 || true
  return 1
}

AUTH_BODY="$PRIV/auth.json"
POSTGREST_BODY="$PRIV/postgrest.json"
node "$(native "$LIB")" build-auth > "$AUTH_BODY"
node "$(native "$LIB")" build-postgrest > "$POSTGREST_BODY"

api PATCH /config/auth "$AUTH_BODY" "$PRIV/patch-auth.out" || exit 1
api PATCH /postgrest "$POSTGREST_BODY" "$PRIV/patch-postgrest.out" || exit 1

api GET /config/auth "" "$PRIV/get-auth.json" || exit 1
api GET /postgrest "" "$PRIV/get-postgrest.json" || exit 1

FAIL=0
echo "verify auth:"
node "$(native "$LIB")" verify auth "$(native "$PRIV/get-auth.json")" || FAIL=1
echo "verify postgrest:"
node "$(native "$LIB")" verify postgrest "$(native "$PRIV/get-postgrest.json")" || FAIL=1

if [ "$FAIL" -ne 0 ]; then
  die "verification found DIFF keys (names above)"
fi
echo "verified: auth and postgrest config match"
