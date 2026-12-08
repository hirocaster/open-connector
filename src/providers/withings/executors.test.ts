import type { ExecutionContext, ResolvedCredential } from "../../core/types.ts";

import { afterEach, describe, expect, it, vi } from "vitest";
import { setDefaultGuardedFetchDnsLookup } from "../../core/guarded-fetch.ts";
import { proxy } from "./executors.ts";

afterEach(() => {
  setDefaultGuardedFetchDnsLookup(null);
  vi.unstubAllGlobals();
});

describe("Withings proxy requests", () => {
  it("rewrites the RPC action and parameters into the form body Withings expects", async () => {
    const calls: Array<{ url: string; body: string; contentType: string | null; authorization: string | null }> = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      calls.push({
        url: input.toString(),
        body: String(init?.body),
        contentType: headers.get("content-type"),
        authorization: headers.get("authorization"),
      });
      return Response.json({ status: 0, body: { measuregrps: [] } });
    });

    const result = await proxy(
      { endpoint: "/measure", method: "POST", query: { action: "getmeas", meastypes: "1,6" } },
      executionContext(),
    );

    // The action and its parameters must leave the URL: Withings reads them from the form body only.
    expect(calls).toEqual([
      {
        url: "https://wbsapi.withings.net/measure",
        body: "action=getmeas&meastypes=1%2C6",
        contentType: "application/x-www-form-urlencoded",
        authorization: "Bearer withings-token",
      },
    ]);
    expect(result).toMatchObject({ ok: true, response: { status: 200 } });
  });

  it("merges a JSON body into the form fields", async () => {
    const bodies: string[] = [];
    vi.stubGlobal("fetch", async (_input: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(String(init?.body));
      return Response.json({ status: 0, body: {} });
    });

    await proxy(
      {
        endpoint: "/v2/measure",
        method: "POST",
        query: { action: "getactivity" },
        body: { startdateymd: "2026-08-01" },
      },
      executionContext(),
    );

    expect(bodies).toEqual(["action=getactivity&startdateymd=2026-08-01"]);
  });

  it("keeps a GET request's fields in the query string, because fetch rejects a GET body", async () => {
    const calls: Array<{ url: string; body: string | null }> = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      // Real fetch builds a Request, which throws when GET/HEAD carries a body.
      new Request(input, init);
      calls.push({ url: input.toString(), body: init?.body === undefined ? null : String(init.body) });
      return Response.json({ status: 0, body: {} });
    });

    const result = await proxy(
      { endpoint: "/measure", method: "GET", query: { action: "getmeas", meastypes: "1" } },
      executionContext(),
    );

    expect(calls).toEqual([{ url: "https://wbsapi.withings.net/measure?action=getmeas&meastypes=1", body: null }]);
    expect(result).toMatchObject({ ok: true, response: { status: 200 } });
  });

  it("keeps a caller's form-encoded string body instead of dropping it", async () => {
    const bodies: string[] = [];
    vi.stubGlobal("fetch", async (_input: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(String(init?.body));
      return Response.json({ status: 0, body: {} });
    });

    await proxy({ endpoint: "/measure", method: "POST", body: "action=getmeas&category=1" }, executionContext());

    expect(bodies).toEqual(["action=getmeas&category=1"]);
  });

  it("rejects a body that is neither an object nor a form string", async () => {
    const result = await proxy({ endpoint: "/measure", method: "POST", body: 42 }, executionContext());

    expect(result).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  });

  it("rejects a path that is not a Withings webservice", async () => {
    const result = await proxy({ endpoint: "/v1/thing", method: "POST" }, executionContext());

    expect(result).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  });
});

function executionContext(): ExecutionContext {
  return {
    getCredential: async (): Promise<ResolvedCredential> => ({
      authType: "oauth2",
      accessToken: "withings-token",
      tokenType: "Bearer",
      refreshToken: "withings-refresh",
      profile: { accountId: "3537173", displayName: "Hibiki", grantedScopes: ["user.metrics"] },
      metadata: {},
    }),
  };
}
