# Follow-ups (minor findings and nice-to-haves left out of the run)

- T1.2 homepage: footer year is build-time (static); redeploy yearly or drop the year. HSTS `preload` kept intentionally.
- T1.3: only confirmation and magic-link email templates are customised; recovery/invite/email-change/reauthentication still use Supabase defaults (with links). Apps never trigger them, but set them to code-only wording later.
- T1.6b: per-email code-check lock lets anyone who knows an address keep that user locked out (5 wrong codes per 10 min, per app instance). Accepted for now; consider keying by (email, address bucket).
- T1.6b: a code accepted for account deletion is spent even when deletion is then refused because a sync is running (UX).
- T1.6b: in Phase 1, deleting an account from todaily leaves TradeViewer's SQLite rows for that user until Phase 2 moves them to Postgres with ON DELETE CASCADE.
- @mattward/auth: getClaims accepts a token revoked elsewhere until it expires (~1 h); requireUser() still uses getUser() for authoritative checks.
- TradeViewer specs (owner sign-off needed, AGENTS.md rule): additive "Amended (T1.6c / D18)" notes were added to FEAT-019, FEAT-027 and specs/04-architecture-and-deployment.md, and FEAT-028 (new) describes the whole change. Copy them to the Obsidian vault. FEAT-026 still says the link email templates are kept in the repo (they were deleted).
- todaily CI checks out mattward-platform main unpinned; pin to a tag/SHA once Phase 2 migrations start landing.
- Leftover PKCE code-verifier cookies (sb-*-code-verifier) stay on .mattward.app after a code sign-in until sign-out; harmless.
- todaily wrong-code message lacks the trailing period that TradeViewer's has (cosmetic).
- 2026-11-28: values.sync 429 back-off test is timing-flaky across files (passes alone and on reruns); follow-up.
- TradeViewer RA budget: `gate` reserves one ra_usage unit per client call but `getJson` can send up to 3 attempts, so during an RA outage real requests can exceed the 5000/day count. Reserve per attempt or use maxAttempts=1 for the budgeted client (fix-2 re-review finding 4).
- TradeViewer custom-trade CSV template: its example row "Justin Jefferson" matches two players, so importing the unmodified template returns 400. Use an `id:<player id>` or an unambiguous name in the example (rehearsal 2 note).
- TradeViewer archive_seed (fix-3 re-review, all minor; latent while production has archive v1): (1) the 40 s budget gate means archive_seed runs only on a near-idle tick and its pause also stops the values queue for that tick; run it first when queued or don't mark the queue paused, and warn after N gate pauses; (2) check message.version against the seed header before importing; (3) make the `archive:seed_failed:<v>` increment tolerate a non-numeric value; (4) update the tick.ts:236 comment to mention the give-up marker.
