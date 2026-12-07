import type { CredentialValidators, ProviderExecutors, ProviderProxyExecutor } from "../../core/types.ts";

import { optionalRecord } from "../../core/cast.ts";
import { defineOAuthProviderExecutors } from "../provider-executors.ts";
import { defineProviderProxy } from "../provider-proxy.ts";
import { withingsApiBaseUrl } from "./api.ts";
import { fetchWithingsAccountProfile, withingsActionHandlers } from "./runtime.ts";

const service = "withings";

export const executors: ProviderExecutors = defineOAuthProviderExecutors(service, withingsActionHandlers);

/**
 * Withings serves RPC-style webservices: the path names the service and the
 * operation arrives as an `action` form field. Callers pass the action and its
 * parameters as proxy query values, and this proxy re-encodes them as the
 * form body every Withings call expects.
 */
export const proxy: ProviderProxyExecutor = defineProviderProxy({
  service,
  baseUrl: withingsApiBaseUrl,
  auth: { type: "oauth_bearer" },
  allowedEndpoint: (endpoint) => /^\/(?:measure|notify|v2\/[a-z0-9]+)$/.test(endpoint),
  customizeRequest({ url, headers, body, setBody }) {
    const fields: Record<string, string> = {};
    for (const [key, value] of url.searchParams) {
      fields[key] = value;
    }
    url.search = "";
    const values = optionalRecord(body);
    if (values) {
      for (const [key, value] of Object.entries(values)) {
        if (value !== undefined && value !== null && value !== "") {
          fields[key] = String(value);
        }
      }
    }
    headers.set("content-type", "application/x-www-form-urlencoded");
    setBody(new URLSearchParams(fields).toString());
  },
});

export const credentialValidators: CredentialValidators = {
  oauth2(input, { fetcher, signal }) {
    return fetchWithingsAccountProfile(input.accessToken, fetcher, signal);
  },
};

export { oauth } from "./oauth.ts";
