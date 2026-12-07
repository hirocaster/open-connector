import type { ActionDefinition, JsonSchema } from "../../core/types.ts";

import { s } from "../../core/json-schema.ts";
import { defineProviderAction } from "../../core/provider-definition.ts";

const service = "withings";

const measureScopes = ["user.metrics"];
const activityScopes = ["user.activity"];
const profileScopes = ["user.info"];

const unixSeconds = s.nonNegativeInteger("A UNIX timestamp in seconds, such as 1735689600.");

const measureType = s.integer({
  minimum: 1,
  description:
    "One Withings measurement type: 1 weight (kg), 4 height (m), 5 fat free mass (kg), 6 fat ratio (%), 8 fat mass weight (kg), 76 muscle mass (kg), 77 hydration (kg), 88 bone mass (kg), 11 heart pulse (bpm), 9/10 diastolic/systolic blood pressure (mmHg), 54 SpO2 (%).",
});

const measurementSchema = s.object(
  "One normalized body measurement.",
  {
    measuredAt: s.nullableString(
      "The measurement time as an ISO 8601 timestamp, or null when Withings reports no date.",
    ),
    timestamp: unixSeconds,
    groupId: s.nullableInteger("The Withings measure group identifier shared by measurements taken together."),
    meastype: measureType,
    name: s.string(
      "The human-readable measurement name reported by Withings, or a generic label for an unmapped type.",
    ),
    unit: s.nullableString(
      "The unit of the returned value, or null for measurement types that carry no unit, such as the atrial fibrillation result.",
    ),
    value: s.number(
      "The measured value already scaled by the exponent Withings reports, in the unit named above. For example 72400 with exponent -3 is returned as 72.4.",
    ),
  },
  { optional: ["measuredAt", "groupId", "unit"] },
);

const activitySchema = s.object(
  "One day of aggregated activity data.",
  {
    date: s.date("The day the activity was recorded, as YYYY-MM-DD."),
    timezone: s.nullableString("The timezone Withings attributes to that day."),
    steps: s.nullableInteger("The number of steps recorded that day."),
    distance: s.nullableNumber("The distance travelled that day, in meters."),
    elevation: s.nullableNumber("The elevation climbed that day, in meters."),
    soft: s.nullableInteger("The seconds spent in soft activity that day."),
    moderate: s.nullableInteger("The seconds spent in moderate activity that day."),
    intense: s.nullableInteger("The seconds spent in intense activity that day."),
    active: s.nullableInteger("The seconds spent in moderate or intense activity that day."),
    calories: s.nullableNumber("The active calories burned that day, in kcal."),
    totalcalories: s.nullableNumber("The total calories burned that day, including passive calories, in kcal."),
    hrAverage: s.nullableInteger("The average heart rate that day, in beats per minute."),
    hrMin: s.nullableInteger("The minimum heart rate that day, in beats per minute."),
    hrMax: s.nullableInteger("The maximum heart rate that day, in beats per minute."),
  },
  {
    optional: [
      "timezone",
      "steps",
      "distance",
      "elevation",
      "soft",
      "moderate",
      "intense",
      "active",
      "calories",
      "totalcalories",
      "hrAverage",
      "hrMin",
      "hrMax",
    ],
  },
);

const profileSchema = s.object(
  "The Withings account profile.",
  {
    userId: s.string("The Withings user identifier of the connected account."),
    firstName: s.nullableString("The first name on the Withings account."),
    lastName: s.nullableString("The last name on the Withings account."),
    shortName: s.nullableString("The three-character short name Withings shows on device screens."),
    gender: s.nullableString("The gender recorded on the account, as reported by Withings."),
    birthdate: s.nullableString("The birthdate as an ISO 8601 timestamp."),
    timezone: s.nullableString("The account's Withings timezone, such as Europe/Paris."),
    createdAt: s.nullableString("The account creation time as an ISO 8601 timestamp."),
    firstWeightMeasureDate: s.nullableString("The date of the account's first weight measurement, as YYYY-MM-DD."),
    firstActivityMeasureDate: s.nullableString("The date of the account's first activity measurement, as YYYY-MM-DD."),
  },
  {
    optional: [
      "firstName",
      "lastName",
      "shortName",
      "gender",
      "birthdate",
      "timezone",
      "createdAt",
      "firstWeightMeasureDate",
      "firstActivityMeasureDate",
    ],
  },
);

const measurementsInput: JsonSchema = s.object(
  "The body measurement query. Provide either a date window or an incremental `lastupdate` cursor, not both.",
  {
    meastype: s.optional(
      s.integer({
        minimum: 1,
        description:
          "Return only this one measurement type: 1 weight (kg), 4 height (m), 5 fat free mass (kg), 6 fat ratio (%), 8 fat mass weight (kg), 76 muscle mass (kg), 77 hydration (kg), 88 bone mass (kg), 11 heart pulse (bpm), 9/10 diastolic/systolic blood pressure (mmHg), 54 SpO2 (%).",
      }),
    ),
    meastypes: s.optional(
      s.array(
        "The measurement types to return. Omit both this and `meastype` to return every type Withings has for the account.",
        measureType,
        { itemDescription: "One Withings measurement type." },
      ),
    ),
    startdate: s.optional(unixSeconds),
    enddate: s.optional(s.nonNegativeInteger("The end of the measurement window as a UNIX timestamp in seconds.")),
    lastupdate: s.optional(
      s.nonNegativeInteger(
        "Return only measurements created or updated after this UNIX timestamp in seconds. Use the previous response's `updatetime` here for incremental synchronization.",
      ),
    ),
    offset: s.optional(
      s.nonNegativeInteger(
        "The offset reported by a previous page whose `more` field was true, used to fetch the next page.",
      ),
    ),
    category: s.optional(
      s.integer({
        minimum: 1,
        maximum: 2,
        description: "1 returns real measurements; 2 returns the user's objectives. Defaults to real measurements.",
      }),
    ),
  },
);

const activityInput: JsonSchema = s.object(
  "The activity query. Provide either a date range or an incremental `lastupdate` cursor, not both.",
  {
    startDate: s.optional(s.date("The first day to return activity for, as YYYY-MM-DD.")),
    endDate: s.optional(s.date("The last day to return activity for, as YYYY-MM-DD.")),
    lastupdate: s.optional(
      s.nonNegativeInteger(
        "Return only activity created or updated after this UNIX timestamp in seconds, instead of a date range.",
      ),
    ),
    offset: s.optional(
      s.nonNegativeInteger(
        "The offset reported by a previous page whose `more` field was true, used to fetch the next page.",
      ),
    ),
    dataFields: s.optional(
      s.array(
        "The activity fields to return. Omit to return the fields this connector normalizes.",
        s.stringEnum([
          "steps",
          "distance",
          "elevation",
          "soft",
          "moderate",
          "intense",
          "active",
          "calories",
          "totalcalories",
          "hr_average",
          "hr_min",
          "hr_max",
          "hr_zone_0",
          "hr_zone_1",
          "hr_zone_2",
          "hr_zone_3",
        ]),
        { itemDescription: "One Withings activity data field name." },
      ),
    ),
  },
);

/**
 * Public Withings action catalog. The three actions cover what a weight-tracking
 * agent needs: measured body composition, the connected account's profile, and
 * daily activity totals.
 */
export const withingsActions: ActionDefinition[] = [
  defineProviderAction(service, {
    name: "get_measurements",
    operationType: "read",
    description:
      "Get body measurements such as weight, fat ratio, fat free mass, and muscle mass from Withings scales. Returns one normalized row per measurement with its time, type, unit, and real value; paginate with `more` and `nextOffset`.",
    requiredScopes: measureScopes,
    inputSchema: measurementsInput,
    outputSchema: s.object("The normalized body measurements returned by Withings.", {
      measurements: s.array("Every measurement in the returned measure groups.", measurementSchema),
      timezone: s.nullableString("The account timezone Withings attributes to the returned dates."),
      updatetime: s.nullableInteger(
        "The server time Withings generated this answer, usable as the next `lastupdate` cursor.",
      ),
      more: s.boolean("Whether Withings holds more rows for this query."),
      nextOffset: s.nullableInteger("The offset to pass as `offset` for the next page, or null on the last page."),
    }),
  }),
  defineProviderAction(service, {
    name: "get_user_info",
    operationType: "read",
    description:
      "Get the profile of the connected Withings account: name, short name, gender, birthdate, timezone, and the dates of the first recorded weight and activity measurements.",
    requiredScopes: profileScopes,
    inputSchema: s.object("No input parameters are required for this action.", {}),
    outputSchema: profileSchema,
  }),
  defineProviderAction(service, {
    name: "list_activity",
    operationType: "read",
    description:
      "List daily aggregated activity from Withings trackers: steps, distance, elevation, active minutes, and burned calories. Requires both startDate and endDate, or an incremental `lastupdate` cursor.",
    requiredScopes: activityScopes,
    inputSchema: activityInput,
    outputSchema: s.object("The normalized daily activity returned by Withings.", {
      activities: s.array("Every activity day in the returned page.", activitySchema),
      more: s.boolean("Whether Withings holds more rows for this query."),
      nextOffset: s.nullableInteger("The offset to pass as `offset` for the next page, or null on the last page."),
    }),
  }),
];
