/**
 * This week's availability, which may differ from the standing preference.
 *
 * Separate and pure because it decides what the planner believes about the week, and a
 * wrong answer here is close to invisible: the plan simply comes out shaped for a normal
 * week, with nothing anywhere saying why.
 *
 * The rule is one-way. A weekly override replaces the standing days for one week; nothing
 * in this file or its callers writes back to `day_preferences`. The override is keyed by
 * week number, so it expires rather than needing to be undone.
 */

/** A day as `day_preferences` stores it. */
export interface StandingDay {
  dow: number;
  canTrain: boolean;
  durationMin: number | null;
}

/** Something physical happening that day which is not a gym session. */
export interface PlannedActivity {
  kind: "pt" | "sport" | "cardio" | "walk" | "other";
  /** What it is, in the user's words. Defaults to the kind's label in the UI. */
  name: string;
  minutes: number | null;
}

/** A day as the check-in captured it, from `checkins.user_constraints`. */
export interface WeeklyDay {
  dow: number;
  canTrain: boolean;
  durationMin: number | null;
  /**
   * Activities on this day, independent of whether it is a training day.
   *
   * Independent on purpose, and this is the whole reason the field exists. PT on Tuesday
   * with no gym session is a day the coach must program around — it is leg work — while
   * `canTrain` is false. The day list only ever carried trainable days, so that Tuesday
   * vanished from the context entirely and the stored rule about leg press the day after
   * PT had nothing to fire against.
   */
  activities: PlannedActivity[];
}

const ACTIVITY_KINDS = ["pt", "sport", "cardio", "walk", "other"] as const;

function parseActivities(raw: unknown): PlannedActivity[] {
  if (!Array.isArray(raw)) return [];
  const out: PlannedActivity[] = [];
  for (const a of raw) {
    if (!a || typeof a !== "object") continue;
    const { kind, name, minutes } = a as Record<string, unknown>;
    if (typeof kind !== "string") continue;
    if (!(ACTIVITY_KINDS as readonly string[]).includes(kind)) continue;
    out.push({
      kind: kind as PlannedActivity["kind"],
      name: typeof name === "string" && name.trim() ? name.trim() : kind,
      minutes:
        typeof minutes === "number" && minutes >= 5 && minutes <= 600
          ? Math.round(minutes)
          : null,
    });
  }
  return out;
}

export interface Availability {
  days: Array<{ dow: number; durationMin: number | null }>;
  /**
   * Activities across the whole week, training days and rest days alike.
   *
   * Kept separate from `days` because `days` is "when can you train" and these are "what
   * else is happening" — filtering them through the training-day list is exactly how PT
   * Tuesday disappeared.
   */
  activities: Array<{ dow: number } & PlannedActivity>;
  /** True when this came from the check-in rather than the standing preference. */
  overridden: boolean;
}

/**
 * Parses whatever is in the jsonb column, which is user-shaped and may be anything.
 *
 * Returns null — not an empty array — for absent or unusable input, because "no override"
 * and "an override saying no days" are different answers and the second one is legitimate:
 * a week with no training in it is a thing someone can mean.
 */
export function parseWeeklyDays(raw: unknown): WeeklyDay[] | null {
  if (!raw || typeof raw !== "object") return null;
  const days = (raw as { days?: unknown }).days;
  if (!Array.isArray(days)) return null;

  const out: WeeklyDay[] = [];
  for (const d of days) {
    if (!d || typeof d !== "object") continue;
    const { dow, canTrain, durationMin } = d as Record<string, unknown>;
    if (typeof dow !== "number" || !Number.isInteger(dow) || dow < 1 || dow > 7) continue;
    if (out.some((x) => x.dow === dow)) continue;
    out.push({
      dow,
      canTrain: canTrain === true,
      // Out-of-range durations are dropped rather than clamped: a clamp invents a number
      // the user did not choose, and null already means "no budget set" downstream.
      durationMin:
        typeof durationMin === "number" && durationMin >= 5 && durationMin <= 300
          ? Math.round(durationMin)
          : null,
      activities: parseActivities((d as Record<string, unknown>).activities),
    });
  }
  return out;
}

/** The days the planner should treat as this week's, and whether they were overridden. */
export function resolveAvailability(input: {
  standing: ReadonlyArray<StandingDay>;
  weekly: ReadonlyArray<WeeklyDay> | null;
}): Availability {
  const { standing, weekly } = input;

  if (weekly) {
    return {
      days: weekly
        .filter((d) => d.canTrain)
        .sort((a, b) => a.dow - b.dow)
        .map((d) => ({ dow: d.dow, durationMin: d.durationMin })),
      // Every day, not just the trainable ones.
      activities: weekly
        .slice()
        .sort((a, b) => a.dow - b.dow)
        .flatMap((d) => d.activities.map((a) => ({ dow: d.dow, ...a }))),
      overridden: true,
    };
  }

  return {
    days: standing
      .filter((d) => d.canTrain)
      .sort((a, b) => a.dow - b.dow)
      .map((d) => ({ dow: d.dow, durationMin: d.durationMin })),
    // The standing preference has no notion of activities; `user_activities` is the
    // recurring equivalent and is rendered separately.
    activities: [],
    overridden: false,
  };
}

/**
 * How many sessions to plan for.
 *
 * The lower of what they committed to and what the week physically allows. Taking the
 * stated figure alone would plan four sessions into two available days; taking the day
 * count alone would plan six sessions for somebody who said they train four times.
 */
export function sessionsThisWeek(
  stated: number | null,
  availableDays: number,
): number | null {
  if (stated === null) return availableDays > 0 ? availableDays : null;
  return Math.min(stated, availableDays);
}
