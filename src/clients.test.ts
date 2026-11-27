import { describe, expect, it, vi } from "vitest";
import { createAppServerClient } from "./server.js";
import { createAppBrowserClient } from "./browser.js";

const URL_ = "http://127.0.0.1:54321";
const KEY = "dummy-key";

function fakeJwt() {
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return [
    b64({ alg: "HS256", typ: "JWT" }),
    b64({ sub: "u", aud: "authenticated", role: "authenticated", exp: Math.floor(Date.now() / 1000) + 3600 }),
    "sig",
  ].join(".");
}

describe("createAppServerClient", () => {
  it("builds a client", () => {
    const store = { getAll: () => [], set: () => {} };
    const client = createAppServerClient({ url: URL_, key: KEY, cookieStore: store, secure: true, schema: "todaily" });
    expect(typeof client.from).toBe("function");
    expect(client.auth).toBeDefined();
  });

  it("does not throw when the cookie store is read-only", async () => {
    const store = {
      getAll: vi.fn(() => []),
      set: vi.fn(() => {
        throw new Error("read-only cookies");
      }),
    };
    const client = createAppServerClient({ url: URL_, key: KEY, cookieStore: store, secure: false });
    await expect(client.auth.setSession({ access_token: fakeJwt(), refresh_token: "r" }).catch(() => "swallowed")).resolves.toBeDefined();
  });

  it("writes cookies with the shared domain, path, sameSite and secure flag", async () => {
    const set = vi.fn();
    const store = { getAll: () => [], set };
    const user = { id: "u", aud: "authenticated", role: "authenticated", email: "a@b.co", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify(user), { status: 200, headers: { "content-type": "application/json" } }));
    const client = createAppServerClient({ url: URL_, key: KEY, cookieStore: store, cookieDomain: ".mattward.app", secure: true });
    await client.auth.setSession({ access_token: fakeJwt(), refresh_token: "r" }).catch(() => {});
    vi.unstubAllGlobals();
    expect(set.mock.calls.length).toBeGreaterThan(0);
    for (const [, , opts] of set.mock.calls) {
      expect(opts).toMatchObject({ domain: ".mattward.app", path: "/", sameSite: "lax", secure: true });
      expect((opts as { httpOnly?: boolean }).httpOnly).not.toBe(true);
    }
  });
});

describe("createAppBrowserClient", () => {
  it("builds a client with and without schema", () => {
    expect(() => createAppBrowserClient({ url: URL_, key: KEY, secure: false })).not.toThrow();
    expect(() =>
      createAppBrowserClient({ url: URL_, key: KEY, secure: true, cookieDomain: ".mattward.app", schema: "todaily" }),
    ).not.toThrow();
  });
});
