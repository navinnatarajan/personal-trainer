import { describe, expect, it } from "vitest";

import { blockingWarnings, type WeekPlan, validatePlan } from "./generate-plan";
import type { CoachContext } from "./types";

/** Minimal context with a library that exercises each movement type. */
function context(): CoachContext {
  const names: Record<string, string> = {
    c1: "Leg Press",
    a1: "Leg Extension",
    a2: "Leg Curl",
    k1: "Hanging Leg Raise",
    k2: "Cable Crunch",
  };
  return {
    exerciseSessions: [],
  loggedActivity: [],
  skippedDays: [],
    identity: { sex: null, heightIn: null, birthYear: null },
    environment: { gymType: null, equipment: [], gymName: null },
    preferences: {
      stylePreference: null,
      excluded: [],
      anchors: [],
      favourites: [],
      tone: "professional" as const,
      durableConstraints: null,
    },
    goals: {
      ordered: [],
      lifecycleStage: "train_and_grow",
      trainingLevel: "intermediate",
      splitPreference: "coach_decides",
    },
    stated: {
      sessionsPerWeek: 4,
      availabilityOverridden: false,
      plannedActivities: [],
      days: [{ dow: 6, durationMin: 60 }],
      checkinDow: 7,
    },
    activities: [],
    measured: {
      weightLbs: null, weightTrend7d: null, weightChange30d: null,
      waistIn: null, waistToHeight: null, asOf: null,
    },
    observed: {
      sessionsPerWeek: 0,
      byWeekday: [], bySessionType: [],
      medianSessionMin: null, budgetedSessionMin: 60,
      daysSinceLastSession: null, totalSessions: 0,
    },
    episodic: {
      unmetInstructions: [], standingAdjustments: [],
      statementsRaised: [], lastWeekNotes: [], rules: [],
    },
    progression: [],
    exerciseNames: names,
    programmable: [
      { id: "leg-press", name: "Leg Press", muscleGroup: "Legs", unit: "lb", incrementLbs: 5, preference: "neutral", movementType: "compound", hasHistory: true },
      { id: "leg-extension", name: "Leg Extension", muscleGroup: "Legs", unit: "lb", incrementLbs: 2.5, preference: "neutral", movementType: "accessory", hasHistory: true },
      { id: "leg-curl", name: "Leg Curl", muscleGroup: "Legs", unit: "lb", incrementLbs: 2.5, preference: "neutral", movementType: "accessory", hasHistory: true },
      { id: "hanging-leg-raise", name: "Hanging Leg Raise", muscleGroup: "Core", unit: "BW", incrementLbs: 0, preference: "neutral", movementType: "core", hasHistory: false },
      { id: "cable-crunch", name: "Cable Crunch", muscleGroup: "Core", unit: "lb", incrementLbs: 5, preference: "neutral", movementType: "core", hasHistory: false },
    ],
    windowWeeks: 4,
    generatedAt: new Date().toISOString(),
  };
}

function plan(exerciseNames: string[]): WeekPlan {
  return {
    headline: "Test week",
    week_note: "A note long enough to pass the schema.",
    sessions: [
      {
        dow: "Sat",
        date: "2026-12-12",
        session_name: "Lower + Core",
        time_budget_min: 60,
        warmup_min: 8,
        warmup_note: "Light sets of the first movement.",
        headline: "Legs then core.",
        exercises: exerciseNames.map((name) => ({
          name,
          sets: 3,
          target_weight: name === "Hanging Leg Raise" ? null : 100,
          target_reps: "12",
          rest_sec: 90,
          superset_group: null,
          tag: null,
          coaching_note: "Do it well.",
        })),
      },
    ],
  };
}

/*
 * Scoped to the ordering concern.
 *
 * A bare /core/i filter now also catches "[group-frequency] Core gets no direct work this
 * week", which is a different principle doing its job correctly — a session of three leg
 * exercises genuinely has no core in it. These tests are about whether anything non-core
 * follows core, so principle findings are excluded rather than asserted against.
 */
const coreWarnings = (names: string[]) =>
  validatePlan(plan(names), context()).filter(
    (w) => /core/i.test(w) && !w.startsWith("["),
  );

describe("core ordering", () => {
  it("accepts a session ending with two core movements", () => {
    // The case that exposed the bug: an earlier check required core to be the single
    // final item, so a correctly ordered session finishing with two core exercises was
    // flagged. The rule is that nothing non-core follows core, not that exactly one does.
    expect(coreWarnings([
      "Leg Press", "Leg Extension", "Leg Curl", "Hanging Leg Raise", "Cable Crunch",
    ])).toEqual([]);
  });

  it("accepts a session ending with one core movement", () => {
    expect(coreWarnings(["Leg Press", "Leg Extension", "Cable Crunch"])).toEqual([]);
  });

  it("accepts a session with no core at all", () => {
    expect(coreWarnings(["Leg Press", "Leg Extension", "Leg Curl"])).toEqual([]);
  });

  it("rejects an accessory placed after core", () => {
    const warnings = coreWarnings([
      "Leg Press", "Cable Crunch", "Leg Extension",
    ]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/non-core work after core/i);
  });

  it("rejects core sandwiched between accessories", () => {
    expect(coreWarnings([
      "Leg Press", "Hanging Leg Raise", "Leg Curl", "Cable Crunch",
    ])).toHaveLength(1);
  });
});

describe("blockingWarnings", () => {
  it("picks out a group getting no work at all", () => {
    // The real finding from the week that shipped without any biceps work.
    expect(
      blockingWarnings([
        "[group-frequency] Biceps gets no direct work this week.",
        "[group-frequency] Core gets no direct work this week.",
      ]),
    ).toHaveLength(2);

    expect(
      blockingWarnings(["[group-frequency] Chest is not trained at all this week."]),
    ).toHaveLength(1);
  });

  it("picks out back-to-back days on one group", () => {
    expect(
      blockingWarnings([
        "[no-consecutive-same-group] Legs were trained on 12-08 and 12-09, back to back.",
      ]),
    ).toHaveLength(1);
  });

  // "Trained once, twice is the target" is a judgement call in a short week, not a rule
  // broken — spending a second generation on it would retry most plans.
  it("leaves a once-instead-of-twice finding alone", () => {
    expect(
      blockingWarnings(["[group-frequency] Chest is trained once this week. Twice is the target."]),
    ).toEqual([]);
  });

  it("leaves weight and budget disagreements alone", () => {
    expect(
      blockingWarnings([
        "Hack Squat has a 200 lb baseline but the plan says 190.",
        "Incline Bench (BB): progression says 130 lb, the plan says 125 — overridden by your own rule.",
        "Upper on Wed reserves no warmup time.",
        "[weekly-capacity] 30 sets a week. Four muscle groups at the minimum needs 40.",
      ]),
    ).toEqual([]);
  });

  it("returns nothing for a clean plan", () => {
    expect(blockingWarnings([])).toEqual([]);
  });
});
