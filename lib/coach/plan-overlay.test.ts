import { describe, expect, it } from "vitest";
import { applyPlanOverlay, type PlanChange, type PlanSession } from "./plan-overlay";

const ex = (name: string, weight: number | null = 100) => ({
  name,
  sets: 3,
  target_weight: weight,
  target_reps: "10",
  rest_sec: 90,
  superset_group: null,
  tag: null,
  coaching_note: "",
});

const session = (exercises: ReturnType<typeof ex>[]): PlanSession => ({
  dow: "Wed",
  date: "2026-12-09",
  session_name: "Upper",
  time_budget_min: 30,
  warmup_min: 8,
  warmup_note: "",
  headline: "",
  exercises,
});

const change = (p: Partial<PlanChange> & Pick<PlanChange, "exerciseName" | "change">): PlanChange => ({
  sessionDate: "2026-12-09",
  replacesName: null,
  targetWeight: null,
  targetReps: null,
  restSec: null,
  sets: null,
  coachingNote: null,
  sortOrder: null,
  ...p,
});

describe("applyPlanOverlay", () => {
  const base = [session([ex("Incline Bench"), ex("Cable Row"), ex("Lateral Raise")])];

  it("returns the plan untouched when there are no changes", () => {
    expect(applyPlanOverlay(base, [])[0].exercises.map((e) => e.name)).toEqual([
      "Incline Bench",
      "Cable Row",
      "Lateral Raise",
    ]);
  });

  it("does not mutate the input", () => {
    applyPlanOverlay(base, [change({ exerciseName: "Cable Row", change: "removed" })]);
    expect(base[0].exercises).toHaveLength(3);
  });

  it("removes an exercise", () => {
    const out = applyPlanOverlay(base, [
      change({ exerciseName: "Cable Row", change: "removed" }),
    ]);
    expect(out[0].exercises.map((e) => e.name)).toEqual(["Incline Bench", "Lateral Raise"]);
  });

  it("appends a plain addition", () => {
    const out = applyPlanOverlay(base, [
      change({ exerciseName: "Face Pull", change: "added", targetWeight: 35 }),
    ]);
    expect(out[0].exercises.map((e) => e.name)).toEqual([
      "Incline Bench",
      "Cable Row",
      "Lateral Raise",
      "Face Pull",
    ]);
    expect(out[0].exercises[3]).toMatchObject({ target_weight: 35, edited: true });
  });

  // The case the index arithmetic exists for: a swap must land where the old exercise was,
  // and the removal has already shifted the array left by the time it is inserted.
  it("puts a swap in the slot it replaced, not at the end", () => {
    const out = applyPlanOverlay(base, [
      change({ exerciseName: "Cable Row", change: "removed" }),
      change({
        exerciseName: "Wide Grip Lat Pulldown",
        change: "added",
        replacesName: "Cable Row",
        targetWeight: 140,
      }),
    ]);
    expect(out[0].exercises.map((e) => e.name)).toEqual([
      "Incline Bench",
      "Wide Grip Lat Pulldown",
      "Lateral Raise",
    ]);
  });

  it("keeps two swaps in their own slots", () => {
    const out = applyPlanOverlay(base, [
      change({ exerciseName: "Incline Bench", change: "removed" }),
      change({ exerciseName: "Cable Row", change: "removed" }),
      change({ exerciseName: "DB Shoulder Press", change: "added", replacesName: "Incline Bench" }),
      change({ exerciseName: "Wide Grip Lat Pulldown", change: "added", replacesName: "Cable Row" }),
    ]);
    expect(out[0].exercises.map((e) => e.name)).toEqual([
      "DB Shoulder Press",
      "Wide Grip Lat Pulldown",
      "Lateral Raise",
    ]);
  });

  it("does not duplicate an exercise the model already prescribed", () => {
    const out = applyPlanOverlay(base, [
      change({ exerciseName: "Cable Row", change: "added" }),
    ]);
    expect(out[0].exercises.filter((e) => e.name === "Cable Row")).toHaveLength(1);
  });

  it("leaves other sessions alone", () => {
    const two = [
      base[0],
      { ...session([ex("Leg Press")]), date: "2026-12-11", dow: "Fri" },
    ];
    const out = applyPlanOverlay(two, [
      change({ exerciseName: "Cable Row", change: "removed" }),
    ]);
    expect(out[0].exercises).toHaveLength(2);
    expect(out[1].exercises.map((e) => e.name)).toEqual(["Leg Press"]);
  });

  it("marks only the added exercises as edited", () => {
    const out = applyPlanOverlay(base, [
      change({ exerciseName: "Face Pull", change: "added" }),
    ]);
    expect(out[0].exercises.filter((e) => e.edited)).toHaveLength(1);
  });
});
