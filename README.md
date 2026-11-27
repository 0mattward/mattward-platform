# mattward-platform

Shared infrastructure for the mattward.app apps:

- **Supabase migrations** for the single hosted project. Every schema (`todaily`, `dynastyff`, `core`) is migrated from this repo, so there is one migration history.
- **`@mattward/auth`**: the shared auth package (cookies, Supabase clients, middleware, email code flow, safe redirects). Apps install it from its GitHub tag tarball. This repo must stay public for that.

## Layout

```
packages/auth/        @mattward/auth (TypeScript source, tests, README)
supabase/             config and migrations for the local and hosted stack
scripts/              release-auth.sh (cuts auth-v<version> tags)
.github/workflows/    CI: auth build/test/typecheck and database reset
docs/                 SPEC.md and PLAYBOOK.md (planning)
```

Tooling: npm workspaces (`packages/*`), Node 22, TypeScript, Vitest.

## Commands

```sh
npm ci                     # install all workspaces
npm run build              # build @mattward/auth into packages/auth/dist
npm test                   # unit tests for @mattward/auth
npm run typecheck          # typecheck @mattward/auth (src and tests)
npm run smoke -w packages/auth  # load the built dist/ entry points with plain Node
scripts/release-auth.sh 0.1.0   # build, smoke, split and tag auth-v0.1.0 locally (no push; needs main == origin/main)
npx -y supabase@3.4.0 start     # local Supabase stack (see note below)
npx -y supabase@3.4.0 db reset  # apply migrations to the local stack
```

Local Supabase: the CLI config is `supabase/config.toml` (copied from todaily's tuned config; the 3.4.0 CLI reads TOML). The project id is `mattward-platform`. New migrations must be named after `20261201000900` (the first pushed set uses future timestamps).

## Releasing the auth package

See `packages/auth/README.md#release`. In short: `scripts/release-auth.sh <version>` creates the tag locally, then `git push origin auth-v<version>` publishes it. Apps pin the tag tarball: `"@mattward/auth": "https://github.com/0mattward/mattward-platform/archive/refs/tags/auth-v<version>.tar.gz"`. Not a git dependency (npm 12 refuses those by default).
