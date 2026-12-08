import type { CredentialValidators, ProviderExecutors, ProviderProxyExecutor } from "../../core/types.ts";

import { optionalRecord } from "../../core/cast.ts";
import { defineOAuthProviderExecutors } from "../provider-executors.ts";
import { defineProviderProxy } from "../provider-proxy.ts";
import { providerInputError } from "../provider-runtime.ts";
import { withingsApiBaseUrl } from "./constants.ts";
import { fetchWithingsAccountProfile, withingsActionHandlers } from "./runtime.ts";

const service = "withings";

export const executors: ProviderExecutors = defineOAuthProviderExecutors(service, withingsActionHandlers, {
  // The egress host is a hardcoded literal in constants.ts, so the DNS check adds
  // nothing here; URL and redirect guards still apply.
  skipDnsValidation: true,
});

/**
 * Withings serves RPC-style webservices: the path names the service and the
 * operation arrives as an `action` form field. Callers pass the action and its
 * parameters as proxy query values, and this proxy re-encodes them as the form
 * body every Withings call expects.
 *
 * A GET or HEAD request cannot carry a body (fetch rejects one when it builds the
 * Request), so those methods keep the same fields in the query string instead.
 * Withings accepts the `action` and its parameters there too.
 */
export const proxy: ProviderProxyExecutor = defineProviderProxy({
  service,
  baseUrl: withingsApiBaseUrl,
  auth: { type: "oauth_bearer" },
  skipDnsValidation: true,
  allowedEndpoint: (endpoint) => /^\/(?:measure|notify|v2\/[a-z0-9]+)$/.test(endpoint),
  customizeRequest({ url, headers, body, method, setBody }) {
    const fields = new URLSearchParams(url.search);
    url.search = "";
    if (typeof body === "string") {
      // A caller may already send Withings' own wire format; keep its fields.
      for (const [key, value] of new URLSearchParams(body)) {
        fields.set(key, value);
      }
    } else if (body !== undefined && body !== null) {
      const values = optionalRecord(body);
      if (!values) {
        throw providerInputError("Withings proxy body must be a JSON object or a form-encoded string");
      }
      for (const [key, value] of Object.entries(values)) {
        if (value !== undefined && value !== null && value !== "") {
          fields.set(key, String(value));
        }
      }
    }

    if (method === "GET" || method === "HEAD") {
      url.search = fields.toString();
      setBody(undefined);
      return;
    }
    headers.set("content-type", "application/x-www-form-urlencoded");
    setBody(fields.toString());
  },
});

export const credentialValidators: CredentialValidators = {
  oauth2(input, { fetcher, signal }) {
    return fetchWithingsAccountProfile(input.accessToken, fetcher, signal);
  },
};

export { oauth } from "./oauth.ts";
