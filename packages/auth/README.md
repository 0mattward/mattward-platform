# @mattward/auth

Shared Supabase auth helpers for the mattward.app apps (todaily, dynastyff, the homepage). It wraps `@supabase/ssr` so every app writes the same cookie on `.mattward.app`, uses the same email code flow, and validates redirects the same way.

It has no UI. Login pages and forms stay in each app.

- **ESM only.** The package is `"type": "module"`. Use `import`, or `await import()` from CommonJS.
- Supports Next.js 15 and 16 (`next` is a peer dependency, `>=15`).

## Install

The package is not on npm. Apps install it from the GitHub tag tarball of this repo. The tag's root is the package, and the compiled `dist/` is committed in the release commit, so installs need no build step.

```json
{
  "dependencies": {
    "@mattward/auth": "https://github.com/0mattward/mattward-platform/archive/refs/tags/auth-v0.1.0.tar.gz",
    "@supabase/ssr": "^0.12",
    "@supabase/supabase-js": "^2.119"
  }
}
```

Replace `0.1.0` with the version you pin. Do not use a git dependency (`github:...#auth-v0.1.0`): npm 12 refuses git dependencies by default. Do not depend on `main`.

The repo `0mattward/mattward-platform` must stay public. GitHub serves tag archives anonymously only for public repos, and installs fail on Vercel without that.

Peer dependencies to install alongside it: `@supabase/ssr@^0.12`, `@supabase/supabase-js@^2.119`, `next>=15`.

## Entry points

| Import | Contents | Use in |
|---|---|---|
| `@mattward/auth` | `getCookieOptions`, `readAuthEnv`, `cookieDomainForHost`, `sendCode`, `verifyCode`, `signOutEverywhere`, `safeNextPath`, `OTP_LENGTH`, `OTP_EXPIRY_SECONDS` | anywhere |
| `@mattward/auth/server` | `createAppServerClient` | Server Components, Server Actions, Route Handlers |
| `@mattward/auth/browser` | `createAppBrowserClient` | Client Components |
| `@mattward/auth/middleware` | `updateSession` | `middleware.ts` / `proxy.ts` |

The root entry is environment-neutral. Server helpers are never re-exported from the root, so browser bundles do not pull them in.

## Usage

### Environment

```ts
import { readAuthEnv, cookieDomainForHost } from "@mattward/auth";

// Server side. Throws an Error naming the missing or invalid variable.
const { url, key, cookieDomain } = readAuthEnv(process.env);
// Defaults: SUPABASE_URL, SUPABASE_ANON_KEY, COOKIE_DOMAIN.
// Custom names: readAuthEnv(env, { urlVar, keyVar, cookieDomainVar }).
```

`COOKIE_DOMAIN` is optional. When set it must look like `.mattward.app`: a leading dot, then at least two labels. `.`, `.app` and `mattward.app` are rejected. Surrounding whitespace is trimmed, and an empty value means host-only. Leave it unset locally so cookies stay host-only on `localhost`.

**Vercel previews:** leave `COOKIE_DOMAIN` unset on preview deployments (`*.vercel.app`). A cookie on `.mattward.app` must not be written for a host that is not under it. Apps should pass the domain per request:

```ts
const domain = cookieDomainForHost(request.nextUrl.hostname, cookieDomain); // undefined unless the host is under the cookie domain
```

**Client components:** Next.js inlines only literal `process.env.NEXT_PUBLIC_*` references at build time. `readAuthEnv(process.env)` and `process.env[name]` do not work in client code. Write the literals, then pass the values in:

```ts
"use client";
const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
```

### Secure flag

Derive `secure` from the app's public URL. Do not hard-code it:

```ts
const APP_URL = process.env.APP_URL!; // for example https://todaily.mattward.app or http://localhost:3000
const secure = APP_URL.startsWith("https://");
```

### Server client

This package does not import `next/headers`. The app passes its cookie store in.

```ts
// src/lib/supabase/server.ts
import "server-only";
import { cookies, headers } from "next/headers";
import { cookieDomainForHost } from "@mattward/auth";
import { createAppServerClient } from "@mattward/auth/server";

export async function createServerSupabase() {
  const cookieStore = await cookies(); // Next 15 and 16 both return a promise here
  const host = (await headers()).get("host") ?? "";
  return createAppServerClient({
    url,
    key,
    cookieStore,
    cookieDomain: cookieDomainForHost(host, cookieDomain),
    secure,
    schema: "todaily", // optional
  });
}
```

`cookieStore` needs `getAll()` and `set(name, value, options)`. Failed writes (Server Components cannot set cookies) are ignored, so the middleware refreshes the session instead.

### Browser client

```ts
"use client";
import { cookieDomainForHost } from "@mattward/auth";
import { createAppBrowserClient } from "@mattward/auth/browser";

// Client code only sees literal NEXT_PUBLIC_* values; derive the rest from location.
const supabase = createAppBrowserClient({
  url: process.env.NEXT_PUBLIC_SUPABASE_URL!,
  key: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
  cookieDomain: cookieDomainForHost(location.hostname, process.env.NEXT_PUBLIC_COOKIE_DOMAIN),
  secure: location.protocol === "https:",
  schema: "todaily",
});
```

### Middleware

```ts
// src/middleware.ts (or proxy.ts on Next 16)
import { NextResponse, type NextRequest } from "next/server";
import { updateSession } from "@mattward/auth/middleware";
import { cookieDomainForHost } from "@mattward/auth";

export async function middleware(request: NextRequest) {
  const { response, claims, applySession } = await updateSession(request, {
    url,
    key,
    cookieDomain: cookieDomainForHost(request.nextUrl.hostname, cookieDomain),
    secure,
  });

  if (!claims && request.nextUrl.pathname.startsWith("/today")) {
    // Redirects must go through applySession, or the refreshed cookies and the no-cache headers are lost.
    return applySession(NextResponse.redirect(new URL("/login", request.url)));
  }
  return response;
}
```

`updateSession` uses `supabase.auth.getClaims()`. It verifies the JWT locally and still refreshes an expired session. `claims` is the verified JWT payload, or `null` when nobody is signed in.

Return `response` for normal pages. For any other response (a redirect, or a JSON 401 from a route), wrap it with `applySession(target)`. It copies the refreshed auth cookies and the `Cache-Control`, `Expires` and `Pragma` headers onto `target`. Those headers stop a CDN from caching a response that sets a session cookie.

### Email code sign-in

```ts
import { sendCode, verifyCode, signOutEverywhere, OTP_LENGTH, OTP_EXPIRY_SECONDS } from "@mattward/auth";

await sendCode(supabase, email, { createUser: true });   // sign-up
await sendCode(supabase, email, { createUser: false });  // sign-in
await verifyCode(supabase, email, code);                 // code is OTP_LENGTH digits
await signOutEverywhere(supabase);                       // signs out on every app
```

Codes only: there is no redirect or magic link. Codes expire after `OTP_EXPIRY_SECONDS` (600).

### Safe redirects

```ts
import { safeNextPath } from "@mattward/auth";

const dest = safeNextPath(searchParams.get("next"));                        // default allowed host: mattward.app
const test = safeNextPath(input, { allowedHosts: ["mattward.test"] });
const dev  = safeNextPath(input, { allowedHosts: ["mattward.test"], allowHttpForDev: true }); // local rehearsal only
```

Returns the input when it is a same-origin path (`/x`) or an `https://` URL on an allowed host or one of its subdomains. Anything else returns `/`. Rejected: `//host`, backslashes, control characters, leading whitespace, non-https schemes, userinfo, non-443 ports, and look-alike hosts such as `mattward.app.evil.com`.

`allowedHosts` entries are trimmed, lowercased and stripped of a leading dot. Empty entries and entries ending in a dot are dropped, so they never match.

`allowHttpForDev` (default `false`) also accepts `http:` on any port, but only for hosts that match `allowedHosts`. Use it only for local `*.mattward.test` rehearsal, never in production; wire it as `allowHttpForDev: process.env.NODE_ENV !== "production"`.

## Cookie options

`getCookieOptions({ cookieDomain, secure })` returns `{ domain, path: "/", sameSite: "lax", secure }`. `httpOnly` is not set, because the browser client reads the session cookie. Every client and middleware in this package applies these options. The options from `@supabase/ssr` are passed to the cookie store unchanged, because the library already merges them and emits host-only removal entries without a domain on purpose.

## Development

From the platform repo root:

```sh
npm ci
npm run build -w packages/auth
npm run smoke -w packages/auth      # loads dist/ entry points with plain Node
npm test -w packages/auth
npm run typecheck -w packages/auth  # src and tests
```

`dist/` is git-ignored in the main branch. It is committed only in release commits.

## Release

Releases are cut from the platform repo root, on `main`, with a clean working tree that matches `origin/main`:

```sh
scripts/release-auth.sh 0.1.0
git push origin auth-v0.1.0
```

The script:

1. Checks that the working tree is clean, that the branch is `main`, and that `HEAD` equals `origin/main` after a fetch. `RELEASE_ALLOW_ANY_BRANCH=1` skips these checks for local testing only.
2. Checks that `packages/auth/package.json` has the given version and that the tag does not exist.
3. Removes `packages/auth/dist`, then builds the package.
4. Runs the smoke test on the built `dist/`.
5. Splits `packages/auth` into a temporary branch with `git subtree split`, so the split root is the package.
6. Commits the built `dist/` (with `git add -f`) on that split and creates the annotated tag `auth-v<version>` on it.
7. Removes the temporary worktree and branch.

It does not push. Push the tag only after review, then bump the app dependency to the tarball URL for the new tag.
