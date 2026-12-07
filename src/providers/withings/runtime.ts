import type { CredentialValidationResult } from "../../core/types.ts";
import type { OAuthProviderContext, ProviderRuntimeHandler } from "../provider-executors.ts";
import type { ProviderFetch } from "../provider-runtime.ts";
import type { WithingsRequestPhase } from "./api.ts";

import {
  compactObject,
  objectArray,
  optionalNumber,
  optionalNumberLike,
  optionalRecord,
  optionalString,
} from "../../core/cast.ts";
import {
  providerInputError,
  providerResponseError,
  requiredResponseString,
  requiredInputString,
} from "../provider-runtime.ts";
import { requestWithingsAction } from "./api.ts";

type WithingsActionHandler = ProviderRuntimeHandler<OAuthProviderContext>;

/** Service path of the legacy user profile webservice. It has no `/v2/` prefix. */
const withingsUserPath = "user";
/** Service path of the body-measure webservice. It has no `/v2/` prefix. */
const withingsMeasurePath = "measure";
/** Service path of the activity webservice. */
const withingsActivityPath = "v2/measure";

/**
 * Display name and unit for the Withings `meastype` values this connector
 * labels. The value returned by the API is already scaled by its `unit`
 * exponent into the unit named here, so this table only describes the result.
 * Types missing from the table keep their numeric type and no unit.
 *
 * Source: Withings API reference, Measure - Getmeas `meastype` table.
 */
const withingsMeasureTypes: Readonly<Record<number, { name: string; unit?: string }>> = {
  1: { name: "Weight", unit: "kg" },
  4: { name: "Height", unit: "m" },
  5: { name: "Fat Free Mass", unit: "kg" },
  6: { name: "Fat Ratio", unit: "%" },
  8: { name: "Fat Mass Weight", unit: "kg" },
  9: { name: "Diastolic Blood Pressure", unit: "mmHg" },
  10: { name: "Systolic Blood Pressure", unit: "mmHg" },
  11: { name: "Heart Pulse", unit: "bpm" },
  12: { name: "Temperature", unit: "°C" },
  54: { name: "SpO2", unit: "%" },
  71: { name: "Body Temperature", unit: "°C" },
  73: { name: "Skin Temperature", unit: "°C" },
  76: { name: "Muscle Mass", unit: "kg" },
  77: { name: "Hydration", unit: "kg" },
  88: { name: "Bone Mass", unit: "kg" },
  91: { name: "Pulse Wave Velocity", unit: "m/s" },
  123: { name: "VO2 Max", unit: "ml/min/kg" },
  130: { name: "Atrial Fibrillation Result" },
  135: { name: "QRS Interval", unit: "ms" },
  136: { name: "PR Interval", unit: "ms" },
  137: { name: "QT Interval", unit: "ms" },
  138: { name: "Corrected QT Interval", unit: "ms" },
  139: { name: "Atrial Fibrillation Result from PPG" },
  147: { name: "Urinary pH", unit: "pH" },
  148: { name: "Urine Specific Gravity" },
  151: { name: "Urinary Nitrites", unit: "µmol/L" },
  155: { name: "Vascular Age", unit: "years" },
  168: { name: "Extracellular Water", unit: "kg" },
  169: { name: "Intracellular Water", unit: "kg" },
  170: { name: "Visceral Fat" },
  182: { name: "Blood Glucose", unit: "mg/dL" },
  204: { name: "Urinary Ketones", unit: "mmol/L" },
  205: { name: "Urinary Vitamin C", unit: "mmol/L" },
  226: { name: "Basal Metabolic Rate", unit: "kcal/day" },
  227: { name: "Metabolic Age", unit: "years" },
  229: { name: "Electrochemical Skin Conductance", unit: "µS" },
  248: { name: "Urinary Calcium", unit: "mmol/L" },
  249: { name: "Urinary Creatinine", unit: "mmol/L" },
  251: { name: "Urinary Calcium/Creatinine Ratio", unit: "mmol/mmol" },
  302: { name: "SpO2", unit: "%" },
  303: { name: "Heart Pulse", unit: "bpm" },
};

/** Action handlers keyed by provider-local action name. */
export const withingsActionHandlers: Record<string, WithingsActionHandler> = {
  get_measurements(input, context) {
    return getWithingsMeasurements(input, context);
  },
  get_user_info(_input, context) {
    return getWithingsUserInfo({
      accessToken: context.accessToken,
      fetcher: context.fetcher,
      phase: "execute",
      signal: context.signal,
    });
  },
  list_activity(input, context) {
    return listWithingsActivity(input, context);
  },
};

/**
 * Resolve the Withings account behind an access token for the `oauth2`
 * credential validator.
 *
 * The public Withings API has no dedicated current-account endpoint: the legacy
 * `user?action=getinfo` webservice is the only one that identifies the account
 * without partner request signing. It is served under the `user.info` scope,
 * which is why the definition adds that scope to `requiredScopes`.
 */
export async function fetchWithingsAccountProfile(
  accessToken: string,
  fetcher: ProviderFetch,
  signal?: AbortSignal,
): Promise<CredentialValidationResult> {
  const profile = await getWithingsUserInfo({
    accessToken,
    fetcher,
    phase: "validate",
    signal,
  });
  const displayName =
    [profile.firstName, profile.lastName].filter((part): part is string => !!part).join(" ") ||
    profile.shortName ||
    `Withings user ${profile.userId}`;

  return {
    profile: {
      accountId: profile.userId,
      displayName,
    },
    metadata: compactObject({
      withingsUserId: profile.userId,
      timezone: profile.timezone,
      gender: profile.gender,
      birthdate: profile.birthdate,
    }),
  };
}

interface WithingsProfileRequest {
  accessToken: string;
  fetcher: ProviderFetch;
  phase: WithingsRequestPhase;
  signal?: AbortSignal;
}

interface WithingsUserProfile {
  userId: string;
  firstName: string | null;
  lastName: string | null;
  shortName: string | null;
  gender: "male" | "female" | null;
  birthdate: string | null;
  timezone: string | null;
  createdAt: string | null;
  firstWeightMeasureDate: string | null;
  firstActivityMeasureDate: string | null;
}

async function getWithingsUserInfo(input: WithingsProfileRequest): Promise<WithingsUserProfile> {
  const body = await requestWithingsAction({
    action: "getinfo",
    path: withingsUserPath,
    accessToken: input.accessToken,
    fetcher: input.fetcher,
    phase: input.phase,
    signal: input.signal,
  });
  const user = optionalRecord(body.user);
  if (!user) {
    throw providerResponseError("Withings user profile response is missing the user object");
  }

  // The identifier is `id` on current responses and `userid` on older ones;
  // either identifies the same account, so both are accepted.
  const userId = optionalNumberLike(user.id) ?? optionalNumberLike(user.userid);
  if (userId === undefined) {
    throw providerResponseError("Withings user profile response is missing the user id");
  }

  const firstMeasure = optionalRecord(user.firstmeasure);
  const genderCode = optionalNumber(user.gender);

  return {
    userId: String(userId),
    firstName: optionalString(user.firstname) ?? null,
    lastName: optionalString(user.lastname) ?? null,
    shortName: optionalString(user.shortname) ?? null,
    gender: genderCode === 0 ? "male" : genderCode === 1 ? "female" : null,
    birthdate: unixSecondsToIso(user.birthdate),
    timezone: optionalString(user.timezone) ?? null,
    createdAt: unixSecondsToIso(user.created),
    firstWeightMeasureDate: optionalString(firstMeasure?.weight) ?? null,
    firstActivityMeasureDate: optionalString(firstMeasure?.activity) ?? null,
  };
}

interface WithingsMeasurement {
  measuredAt: string | null;
  timestamp: number;
  groupId: number | null;
  meastype: number;
  name: string;
  unit: string | null;
  value: number;
}

async function getWithingsMeasurements(
  input: Record<string, unknown>,
  context: OAuthProviderContext,
): Promise<unknown> {
  const meastypes = readMeasureTypes(input);
  const startdate = readUnixSeconds(input.startdate, "startdate");
  const enddate = readUnixSeconds(input.enddate, "enddate");
  const lastupdate = readUnixSeconds(input.lastupdate, "lastupdate");
  if (lastupdate !== undefined && (startdate !== undefined || enddate !== undefined)) {
    throw providerInputError("lastupdate cannot be combined with startdate or enddate");
  }
  if (startdate !== undefined && enddate !== undefined && enddate < startdate) {
    throw providerInputError("enddate must not be earlier than startdate");
  }
  const offset = readOffset(input.offset);
  const category = readCategory(input.category);

  const body = await requestWithingsAction({
    action: "getmeas",
    path: withingsMeasurePath,
    accessToken: context.accessToken,
    fetcher: context.fetcher,
    phase: "execute",
    signal: context.signal,
    fields: {
      meastypes: meastypes.length > 0 ? meastypes.join(",") : undefined,
      startdate,
      enddate,
      lastupdate,
      offset,
      category,
    },
  });

  const measurements: WithingsMeasurement[] = [];
  for (const group of objectArray(body.measuregrps, "measuregrps", providerResponseError)) {
    const groupId = optionalNumber(group.grpid) ?? null;
    const timestamp = optionalNumber(group.date);
    if (timestamp === undefined) {
      throw providerResponseError("Withings measure group is missing its date");
    }
    for (const measure of objectArray(group.measures, "measures", providerResponseError)) {
      const meastype = optionalNumber(measure.type);
      const value = optionalNumber(measure.value);
      const exponent = optionalNumber(measure.unit);
      if (meastype === undefined || value === undefined || exponent === undefined) {
        throw providerResponseError("Withings measure is missing its type, value, or unit");
      }
      const type = withingsMeasureTypes[meastype];
      measurements.push({
        measuredAt: unixSecondsToIso(timestamp),
        timestamp,
        groupId,
        meastype,
        name: type?.name ?? `Measure type ${meastype}`,
        unit: type?.unit ?? null,
        value: scaledMeasureValue(value, exponent),
      });
    }
  }

  return {
    measurements,
    timezone: optionalString(body.timezone) ?? null,
    updatetime: optionalNumber(body.updatetime) ?? null,
    more: hasMoreRows(body.more),
    nextOffset: optionalNumber(body.offset) ?? null,
  };
}

interface WithingsActivity {
  date: string;
  timezone: string | null;
  steps: number | null;
  distance: number | null;
  elevation: number | null;
  soft: number | null;
  moderate: number | null;
  intense: number | null;
  active: number | null;
  calories: number | null;
  totalcalories: number | null;
  hrAverage: number | null;
  hrMin: number | null;
  hrMax: number | null;
}

async function listWithingsActivity(input: Record<string, unknown>, context: OAuthProviderContext): Promise<unknown> {
  const startdateymd = readYearMonthDay(input.startDate, "startDate");
  const enddateymd = readYearMonthDay(input.endDate, "endDate");
  const lastupdate = readUnixSeconds(input.lastupdate, "lastupdate");
  if (lastupdate !== undefined && (startdateymd !== undefined || enddateymd !== undefined)) {
    throw providerInputError("lastupdate cannot be combined with startDate or endDate");
  }
  // Both ends of the window are required because Withings answers a single-day
  // request with one bare activity object instead of an `activities` list.
  if (lastupdate === undefined && (!startdateymd || !enddateymd)) {
    throw providerInputError("Provide startDate and endDate, or lastupdate");
  }
  const offset = readOffset(input.offset);
  const dataFields = readActivityFields(input.dataFields);

  const body = await requestWithingsAction({
    action: "getactivity",
    path: withingsActivityPath,
    accessToken: context.accessToken,
    fetcher: context.fetcher,
    phase: "execute",
    signal: context.signal,
    fields: {
      startdateymd,
      enddateymd,
      lastupdate,
      offset,
      data_fields: dataFields && dataFields.length > 0 ? dataFields.join(",") : undefined,
    },
  });

  const activities: WithingsActivity[] = objectArray(body.activities, "activities", providerResponseError).map(
    (activity) => ({
      date: requiredResponseString(activity.date, "Withings activity date"),
      timezone: optionalString(activity.timezone) ?? null,
      steps: optionalNumber(activity.steps) ?? null,
      distance: optionalNumber(activity.distance) ?? null,
      elevation: optionalNumber(activity.elevation) ?? null,
      soft: optionalNumber(activity.soft) ?? null,
      moderate: optionalNumber(activity.moderate) ?? null,
      intense: optionalNumber(activity.intense) ?? null,
      active: optionalNumber(activity.active) ?? null,
      calories: optionalNumber(activity.calories) ?? null,
      totalcalories: optionalNumber(activity.totalcalories) ?? null,
      hrAverage: optionalNumber(activity.hr_average) ?? null,
      hrMin: optionalNumber(activity.hr_min) ?? null,
      hrMax: optionalNumber(activity.hr_max) ?? null,
    }),
  );

  return {
    activities,
    more: hasMoreRows(body.more),
    nextOffset: optionalNumber(body.offset) ?? null,
  };
}

/**
 * Convert a Withings measure into its real value. The API reports an integer
 * value plus the power of ten to apply (`value * 10^unit`); a negative exponent
 * is applied as a division so the common cases (72.4 kg from 72400 with unit -3)
 * come out without binary floating-point noise.
 */
function scaledMeasureValue(value: number, exponent: number): number {
  if (!Number.isInteger(exponent)) {
    return value * 10 ** exponent;
  }
  return exponent >= 0 ? value * 10 ** exponent : value / 10 ** -exponent;
}

/** Withings reports pagination as `1` or `true`; anything else means the last page. */
function hasMoreRows(value: unknown): boolean {
  return value === true || optionalNumber(value) === 1;
}

function unixSecondsToIso(value: unknown): string | null {
  const seconds = optionalNumber(value);
  if (seconds === undefined) {
    return null;
  }
  const date = new Date(seconds * 1000);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function readMeasureTypes(input: Record<string, unknown>): number[] {
  const types: number[] = [];
  const single = input.meastype;
  if (single !== undefined) {
    types.push(readMeasureType(single, "meastype"));
  }
  const list = input.meastypes;
  if (list !== undefined) {
    if (!Array.isArray(list)) {
      throw providerInputError("meastypes must be an array of measure type integers");
    }
    for (const item of list) {
      types.push(readMeasureType(item, "meastypes item"));
    }
  }
  return types;
}

function readMeasureType(value: unknown, fieldName: string): number {
  const type = optionalNumber(value);
  if (type === undefined || !Number.isInteger(type) || type < 1) {
    throw providerInputError(`${fieldName} must be a positive measure type integer`);
  }
  return type;
}

function readActivityFields(value: unknown): string[] | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!Array.isArray(value)) {
    throw providerInputError("dataFields must be an array of activity field names");
  }
  return value.map((item) => requiredInputString(item, "dataFields item"));
}

function readOffset(value: unknown): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  const offset = optionalNumber(value);
  if (offset === undefined || !Number.isInteger(offset) || offset < 0) {
    throw providerInputError("offset must be a non-negative integer");
  }
  return offset;
}

/** `category` is 1 for real measures and 2 for user objectives. */
function readCategory(value: unknown): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  const category = optionalNumber(value);
  if (category !== 1 && category !== 2) {
    throw providerInputError("category must be 1 (real measures) or 2 (user objectives)");
  }
  return category;
}

function readUnixSeconds(value: unknown, fieldName: string): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  const seconds = optionalNumber(value);
  if (seconds === undefined || !Number.isInteger(seconds) || seconds < 0) {
    throw providerInputError(`${fieldName} must be a UNIX timestamp in seconds`);
  }
  return seconds;
}

function readYearMonthDay(value: unknown, fieldName: string): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  const text = optionalString(value);
  if (!text || !/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    throw providerInputError(`${fieldName} must be a date in YYYY-MM-DD format`);
  }
  return text;
}
