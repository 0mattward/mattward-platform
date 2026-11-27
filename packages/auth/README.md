# @mattward/auth

Shared Supabase auth helpers for the mattward.app apps (todaily, dynastyff, the homepage). It wraps `@supabase/ssr` so every app writes the same cookie on `.mattward.app`, uses the same email code flow, and validates redirects the same way.

It has no UI. Login pages and forms stay in each app.

Supports Next.js 15 and 16 (`next` is a peer dependency, `>=15`).

## Install

The package is not on npm. Apps depend on a git tag of this repo. The tag's root is the package, and the compiled `dist/` is committed in the release commit, so installs need no build step.

```json
{
  "dependencies": {
    "@mattward/auth": "github:0mattward/mattward-platform#auth-v0.1.0",
    "@supabase/ssr": "^0.12",
    "@supabase/supabase-js": "^2.119"
  }
}
```

Peer dependencies to install alongside it: `@supabase/ssr@^0.12`, `@supabase/supabase-js@^2.119`, `next>=15`.

Pin the tag. Do not depend on `main`.

## Entry points

| Import | Contents | Use in |
|---|---|---|
| `@mattward/auth` | `getCookieOptions`, `readAuthEnv`, `sendCode`, `verifyCode`, `signOutEverywhere`, `safeNextPath`, `OTP_LENGTH`, `OTP_EXPIRY_SECONDS` | anywhere |
| `@mattward/auth/server` | `createAppServerClient` | Server Components, Server Actions, Route Handlers |
| `@mattward/auth/browser` | `createAppBrowserClient` | Client Components |
| `@mattward/auth/middleware` | `updateSession` | `middleware.ts` / `proxy.ts` |

The root entry is environment-neutral. Server helpers are never re-exported from the root, so browser bundles do not pull them in.

## Usage

### Environment

```ts
import { readAuthEnv } from "@mattward/auth";

// Throws an Error naming the missing or invalid variable.
const { url, key, cookieDomain } = readAuthEnv(process.env, {
  urlVar: "NEXT_PUBLIC_SUPABASE_URL",
  keyVar: "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
});
```

Defaults are `SUPABASE_URL` and `SUPABASE_ANON_KEY`. `COOKIE_DOMAIN` is optional. When set it must start with a dot (`.mattward.app`). Leave it unset locally so cookies stay host-only on `localhost`.

### Server client

This package does not import `next/headers`. The app passes its cookie store in.

```ts
// src/lib/supabase/server.ts
import "server-only";
import { cookies } from "next/headers";
import { createAppServerClient } from "@mattward/auth/server";

export async function createServerSupabase() {
  const cookieStore = await cookies(); // Next 15 and 16 both return a promise here
  return createAppServerClient({
    url,
    key,
    cookieStore,
    cookieDomain,
    secure: url.startsWith("https://"),
    schema: "todaily", // optional
  });
}
```

`cookieStore` needs `getAll()` and `set(name, value, options)`. Failed writes (Server Components cannot set cookies) are ignored, so the middleware refreshes the session instead.

### Browser client

```ts
"use client";
import { createAppBrowserClient } from "@mattward/auth/browser";

const supabase = createAppBrowserClient({ url, key, cookieDomain, secure: true, schema: "todaily" });
```

### Middleware

```ts
// src/middleware.ts (or proxy.ts on Next 16)
import { NextResponse, type NextRequest } from "next/server";
import { updateSession } from "@mattward/auth/middleware";

export async function middleware(request: NextRequest) {
  const { response, user } = await updateSession(request, { url, key, cookieDomain, secure: true });
  if (!user && request.nextUrl.pathname.startsWith("/today")) {
    return NextResponse.redirect(new URL("/login", request.url));
  }
  return response;
}
```

Return `response` so refreshed cookies reach the browser. Do not create a new response that drops them.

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
```

Returns the input when it is a same-origin path (`/x`) or an `https://` URL on an allowed host or one of its subdomains. Anything else returns `/`. Rejected: `//host`, backslashes, control characters, leading whitespace, non-https schemes, userinfo, non-443 ports, and look-alike hosts such as `mattward.app.evil.com`.

## Cookie options

`getCookieOptions({ cookieDomain, secure })` returns `{ domain, path: "/", sameSite: "lax", secure }`. `httpOnly` is not set, because the browser client reads the session cookie. Every client in this package applies these options.

## Development

From the platform repo root:

```sh
npm ci
npm run build -w packages/auth
npm test -w packages/auth
npm run typecheck -w packages/auth
```

`dist/` is git-ignored in the main branch. It is committed only in release commits.

## Release

Releases are cut from the platform repo root with a clean working tree:

```sh
scripts/release-auth.sh 0.1.0
git push origin auth-v0.1.0
```

The script:

1. Checks that `packages/auth/package.json` has the given version and that the tag does not exist.
2. Builds the package.
3. Splits `packages/auth` into a temporary branch with `git subtree split`, so the split root is the package.
4. Commits the built `dist/` (with `git add -f`) on that split and creates the annotated tag `auth-v<version>` on it.
5. Removes the temporary worktree and branch.

It does not push. Push the tag only after review, then bump the app dependency to the new tag.
