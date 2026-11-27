import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server.js";
import { updateSession } from "./middleware.js";

const URL_ = "http://127.0.0.1:54321";
const KEY = "dummy-key";
const COOKIE = "sb-127-auth-token";

function b64(o: unknown) {
  return Buffer.from(JSON.stringify(o)).toString("base64url");
}

function jwt(expOffsetSeconds: number, sub = "user-1") {
  const exp = Math.floor(Date.now() / 1000) + expOffsetSeconds;
  return [b64({ alg: "HS256", typ: "JWT" }), b64({ sub, aud: "authenticated", role: "authenticated", exp }), "sig"].join(".");
}

const user = { id: "user-1", aud: "authenticated", role: "authenticated", email: "a@b.co", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };

/** Stubs Supabase Auth: the refresh grant returns a new session, /user returns the user. */
function stubAuthFetch() {
  const fresh = jwt(3600, "user-1");
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (href.includes("grant_type=refresh_token")) {
      return new Response(
        JSON.stringify({ access_token: fresh, token_type: "bearer", expires_in: 3600, refresh_token: "rotated", user }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return new Response(JSON.stringify(user), { status: 200, headers: { "content-type": "application/json" } });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function requestWithSession(accessToken: string) {
  const expiresAt = (JSON.parse(Buffer.from(accessToken.split(".")[1] ?? "", "base64url").toString()) as { exp: number }).exp;
  const session = { access_token: accessToken, refresh_token: "r", expires_in: 3600, expires_at: expiresAt, token_type: "bearer", user };
  return new NextRequest(new Request("https://todaily.mattward.app/today", {
    headers: { cookie: `${COOKIE}=base64-${Buffer.from(JSON.stringify(session)).toString("base64url")}` },
  }));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("updateSession", () => {
  it("returns null claims and no refresh when nobody is signed in", async () => {
    stubAuthFetch();
    const request = new NextRequest(new Request("https://todaily.mattward.app/today"));
    const result = await updateSession(request, { url: URL_, key: KEY, secure: true, cookieDomain: ".mattward.app" });
    expect(result.claims).toBeNull();
    expect(result.response.headers.get("cache-control")).toBeNull();
  });

  it("refreshes an expired session and sets the no-cache headers with the cookies", async () => {
    stubAuthFetch();
    const result = await updateSession(requestWithSession(jwt(-600)), {
      url: URL_,
      key: KEY,
      secure: true,
      cookieDomain: ".mattward.app",
    });

    expect(result.claims).toMatchObject({ sub: "user-1" });
    expect(result.response.headers.get("cache-control")).toBe("private, no-cache, no-store, must-revalidate, max-age=0");
    expect(result.response.headers.get("pragma")).toBe("no-cache");
    const setCookie = result.response.cookies.getAll().find((c) => c.name.startsWith(COOKIE));
    expect(setCookie).toBeDefined();
    expect(setCookie?.domain).toBe(".mattward.app");
    expect(setCookie?.secure).toBe(true);
  });

  it("applySession carries cookies and cache headers onto a redirect", async () => {
    stubAuthFetch();
    const result = await updateSession(requestWithSession(jwt(-600)), {
      url: URL_,
      key: KEY,
      secure: true,
      cookieDomain: ".mattward.app",
    });

    const redirect = result.applySession(NextResponse.redirect(new URL("/login", "https://todaily.mattward.app")));
    expect(redirect.status).toBe(307);
    expect(redirect.headers.get("cache-control")).toBe("private, no-cache, no-store, must-revalidate, max-age=0");
    expect(redirect.headers.get("pragma")).toBe("no-cache");
    expect(redirect.cookies.getAll().some((c) => c.name.startsWith(COOKIE) && c.domain === ".mattward.app")).toBe(true);
  });

  it("does not add cache headers when no cookie was written", async () => {
    stubAuthFetch();
    const result = await updateSession(requestWithSession(jwt(3600)), { url: URL_, key: KEY, secure: false });
    const target = result.applySession(NextResponse.json({ error: "unauthorized" }, { status: 401 }));
    expect(target.status).toBe(401);
    expect(target.headers.get("cache-control")).toBeNull();
  });
});
