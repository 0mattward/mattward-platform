# Decisions during the run

- 2026-11-27: Quoted HOMEPAGE_HEADLINE in cutover.env (unquoted spaces broke sourcing).
- 2026-11-27: @mattward/auth distributed as GitHub tag tarball URL (https://github.com/0mattward/mattward-platform/archive/refs/tags/auth-v<ver>.tar.gz), not a git dependency: npm 12 defaults to allow-git=none.
- 2026-11-27: Supabase CLI 3.4.0 init writes supabase/config.jsonc (not config.toml); T1.3 edits config.jsonc.
- 2026-11-27: Platform supabase config uses config.toml copied from todaily (tuned settings) instead of CLI-generated config.jsonc. T1.3 branched from p1/scaffold to run in parallel with the T1.1 fix round.
