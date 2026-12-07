import type { OAuthClientConfig } from "../../oauth/oauth-client-config-service.ts";
import type { OAuthProviderContext } from "../provider-executors.ts";
import type { ProviderFetch } from "../provider-runtime.ts";

import { describe, expect, it } from "vitest";
import { oauth } from "./oauth.ts";
import { fetchWithingsAccountProfile, withingsActionHandlers } from "./runtime.ts";

describe("Withings measurement requests", () => {
  it("scales the reported value by its exponent and normalizes each row", async () => {
    const requests: string[] = [];
    const output = await withingsActionHandlers.get_measurements!(
      { meastypes: [1, 6], startdate: 1735689600, enddate: 1735776000 },
      context(
        recordingFetcher(requests, {
          status: 0,
          body: {
            updatetime: 1735777000,
            timezone: "Asia/Tokyo",
            measuregrps: [
              {
                grpid: 12345,
                date: 1735693200,
                measures: [
                  { type: 1, value: 72400, unit: -3 },
                  { type: 6, value: 1820, unit: -2 },
                ],
              },
            ],
            more: 0,
          },
        }),
      ),
    );

    expect(requests).toEqual(["https://wbsapi.withings.net/measure"]);
    expect(output).toEqual({
      measurements: [
        {
          measuredAt: "2025-01-01T01:00:00.000Z",
          timestamp: 1735693200,
          groupId: 12345,
          meastype: 1,
          name: "Weight",
          unit: "kg",
          value: 72.4,
        },
        {
          measuredAt: "2025-01-01T01:00:00.000Z",
          timestamp: 1735693200,
          groupId: 12345,
          meastype: 6,
          name: "Fat Ratio",
          unit: "%",
          value: 18.2,
        },
      ],
      timezone: "Asia/Tokyo",
      updatetime: 1735777000,
      more: false,
      nextOffset: null,
    });
  });

  it("sends the filter fields as a form body, not as a query string", async () => {
    const bodies: string[] = [];
    await withingsActionHandlers.get_measurements!(
      { meastype: 1, lastupdate: 1735689600, offset: 10, category: 1 },
      context(formRecordingFetcher(bodies, { status: 0, body: { measuregrps: [], more: 1, offset: 20 } })),
    );

    expect(bodies).toEqual(["action=getmeas&meastypes=1&lastupdate=1735689600&offset=10&category=1"]);
  });

  it("reports an unknown measurement type instead of dropping it", async () => {
    const output = await withingsActionHandlers.get_measurements!(
      { meastypes: [999] },
      context(
        jsonFetcher({
          status: 0,
          body: { measuregrps: [{ date: 1735693200, measures: [{ type: 999, value: 5, unit: 0 }] }] },
        }),
      ),
    );

    expect(output).toMatchObject({ measurements: [{ name: "Measure type 999", unit: null, value: 5 }] });
  });

  it("rejects lastupdate combined with a date window", async () => {
    await expect(
      withingsActionHandlers.get_measurements!(
        { startdate: 1735689600, lastupdate: 1735689600 },
        context(jsonFetcher({ status: 0, body: { measuregrps: [] } })),
      ),
    ).rejects.toMatchObject({ status: 400 });
  });
});

describe("Withings envelope errors", () => {
  it("maps a non-zero status to a provider error that keeps the status and message", async () => {
    await expect(
      withingsActionHandlers.get_measurements!(
        {},
        context(jsonFetcher({ status: 601, body: {}, error: "Too Many Requests" })),
      ),
    ).rejects.toMatchObject({ status: 429, message: "Withings request failed (status 601): Too Many Requests" });
  });

  it("treats a rejected token during validation as invalid input", async () => {
    await expect(
      fetchWithingsAccountProfile("bad-token", jsonFetcher({ status: 401, body: {}, error: "invalid_token" })),
    ).rejects.toMatchObject({ status: 400, message: "Withings request failed (status 401): invalid_token" });
  });

  it("reports a malformed envelope as an upstream failure", async () => {
    await expect(withingsActionHandlers.get_user_info!({}, context(jsonFetcher({ user: {} })))).rejects.toMatchObject({
      status: 502,
    });
  });
});

describe("Withings user profile", () => {
  it("identifies the account by name and reports the profile fields", async () => {
    const result = await fetchWithingsAccountProfile(
      "withings-token",
      jsonFetcher({
        status: 0,
        body: {
          user: {
            id: 3537173,
            firstname: "Hibiki",
            lastname: "Ohtsuka",
            shortname: "HIB",
            gender: 0,
            birthdate: 631152000,
            timezone: "Asia/Tokyo",
            created: 1409841457,
            firstmeasure: { weight: "2013-08-27", activity: "2014-08-14" },
          },
        },
      }),
    );

    expect(result.profile).toEqual({ accountId: "3537173", displayName: "Hibiki Ohtsuka" });
    expect(result.metadata).toMatchObject({ withingsUserId: "3537173", timezone: "Asia/Tokyo", gender: "male" });
  });

  it("falls back to the short name when no full name is set", async () => {
    const result = await fetchWithingsAccountProfile(
      "withings-token",
      jsonFetcher({ status: 0, body: { user: { userid: 7, shortname: "HIB" } } }),
    );

    expect(result.profile).toEqual({ accountId: "7", displayName: "HIB" });
  });
});

describe("Withings activity requests", () => {
  it("normalizes the activity rows and keeps the raw heart rate fields", async () => {
    const bodies: string[] = [];
    const output = await withingsActionHandlers.list_activity!(
      { startDate: "2026-08-01", endDate: "2026-08-02" },
      context(
        formRecordingFetcher(bodies, {
          status: 0,
          body: {
            activities: [
              { date: "2026-08-01", timezone: "Asia/Tokyo", steps: 6200, distance: 3.4, totalcalories: 2100 },
            ],
            more: true,
            offset: 200,
          },
        }),
      ),
    );

    expect(bodies).toEqual(["action=getactivity&startdateymd=2026-08-01&enddateymd=2026-08-02"]);
    expect(output).toMatchObject({
      activities: [{ date: "2026-08-01", steps: 6200, distance: 3.4, totalcalories: 2100, hrAverage: null }],
      more: true,
      nextOffset: 200,
    });
  });

  it("requires both ends of the window because a single day has a different shape", async () => {
    await expect(
      withingsActionHandlers.list_activity!(
        { startDate: "2026-08-01" },
        context(jsonFetcher({ status: 0, body: { activities: [] } })),
      ),
    ).rejects.toMatchObject({ status: 400 });
  });
});

describe("Withings token requests", () => {
  it("unwraps the token envelope and keeps the rotated refresh token", async () => {
    const bodies: string[] = [];
    const result = await oauth.refreshAccessToken!({
      refreshToken: "old-refresh",
      clientConfig: clientConfig(),
      metadata: {},
      fetcher: formRecordingFetcher(bodies, {
        status: 0,
        body: {
          userid: 3537173,
          access_token: "new-access",
          refresh_token: "new-refresh",
          scope: "user.metrics,user.activity",
          expires_in: 10800,
          token_type: "Bearer",
        },
      }),
      createError: (message) => new Error(message),
    });

    expect(bodies).toEqual([
      "action=requesttoken&grant_type=refresh_token&refresh_token=old-refresh&client_id=client-1&client_secret=secret-1",
    ]);
    expect(result).toMatchObject({
      accessToken: "new-access",
      refreshToken: "new-refresh",
      tokenType: "Bearer",
      metadata: { scope: "user.metrics,user.activity", userid: 3537173 },
    });
    expect(result.expiresAt).toBeDefined();
  });

  it("reports a non-zero token status without echoing the body", async () => {
    await expect(
      oauth.exchangeCode!({
        code: "auth-code",
        clientConfig: clientConfig(),
        redirectUri: "https://localhost/callback",
        tokenUrl: "https://wbsapi.withings.net/v2/oauth2",
        fetcher: jsonFetcher({ status: 503, body: {}, error: "invalid client id/secret" }),
        createError: (message) => new Error(message),
      }),
    ).rejects.toThrow(/status 503: invalid client id\/secret/);
  });
});

function clientConfig(): OAuthClientConfig {
  return { service: "withings", clientId: "client-1", clientSecret: "secret-1", extra: {}, secretExtra: {} };
}

function context(fetcher: ProviderFetch): OAuthProviderContext {
  return { accessToken: "withings-token", fetcher };
}

function jsonFetcher(payload: unknown, status = 200): ProviderFetch {
  return async () => Response.json(payload, { status });
}

function recordingFetcher(requests: string[], payload: unknown, status = 200): ProviderFetch {
  return async (input) => {
    requests.push(input instanceof Request ? input.url : input.toString());
    return Response.json(payload, { status });
  };
}

function formRecordingFetcher(bodies: string[], payload: unknown, status = 200): ProviderFetch {
  return async (_input, init) => {
    bodies.push(String(init?.body));
    return Response.json(payload, { status });
  };
}
