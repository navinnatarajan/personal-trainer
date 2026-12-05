import { describe, expect, it } from "vitest";
import {
  findNeglectedMuscleGroups,
  summariseMuscleGroups,
  type GroupExercise,
} from "./muscle-balance";
import type { ExerciseSession, ProgressionState } from "../types";

const TODAY = "2026-12-04";

const EX: GroupExercise[] = [
  { id: "bench", name: "Incline Bench (BB)", muscleGroup: "Chest", preference: "anchor" },
  { id: "fly", name: "Cable Fly", muscleGroup: "Chest", preference: "neutral" },
  { id: "pulldown", name: "Wide Grip Lat Pulldown", muscleGroup: "Back", preference: "anchor" },
  { id: "plank", name: "Plank", muscleGroup: "Core", preference: "neutral" },
];

function sess(
  exerciseId: string,
  date: string,
  weightLbs: number,
  reps = 8,
  sets = 3,
): ExerciseSession {
  return {
    exerciseId,
    date: new Date(`${date}T00:00:00Z`),
    targetReps: String(reps),
    representative: true,
    position: null,
    restSec: null,
    sets: Array.from({ length: sets }, (_, i) => ({
      setNumber: i + 1,
      weightLbs,
      reps,
      rir: null,
    })),
  };
}

const prog = (exerciseId: string, action: string, nextWeight: number): ProgressionState => ({
  exerciseId,
  action: action as ProgressionState["action"],
  nextWeight,
  nextTargetReps: "8",
  reason: "",
});

describe("summariseMuscleGroups", () => {
  const history = [
    sess("bench", "2026-11-13", 125),
    sess("bench", "2026-11-20", 125),
    sess("bench", "2026-11-27", 125),
    sess("pulldown", "2026-12-01", 140),
  ];
  const progression = [
    prog("bench", "add_weight", 130),
    prog("pulldown", "add_reps", 140),
  ];
  // Bench has earned a jump above, so it is deliberately NOT stalled in `summary`; the
  // held-versus-broken distinction is exercised in its own test below.
  const summary = summariseMuscleGroups({
    exercises: EX, history, progression, today: TODAY, windowWeeks: 4,
  });
  const get = (g: string) => summary.find((s) => s.group === g)!;

  it("includes a group with no history rather than omitting it", () => {
    // A missing row reads as "no data". A row saying "never trained" is the finding — it
    // is how Core being prescribed and never performed became visible at all.
    expect(get("Core")).toBeDefined();
    expect(get("Core").neverTrained).toBe(true);
    expect(get("Core").daysSinceTrained).toBeNull();
    expect(get("Core").setsInWindow).toBe(0);
  });

  it("does not invent an anchor for a group that has none", () => {
    expect(get("Core").starred).toBeNull();
  });

  it("counts sets inside the window and reports days since last trained", () => {
    expect(get("Chest").setsInWindow).toBe(9);
    expect(get("Back").daysSinceTrained).toBe(3);
  });

  it("excludes sessions older than the window from the set count", () => {
    const old = [...history, sess("fly", "2026-01-01", 95)];
    const s = summariseMuscleGroups({
      exercises: EX, history: old, progression, today: TODAY, windowWeeks: 4,
    }).find((x) => x.group === "Chest")!;
    expect(s.setsInWindow).toBe(9);
    // Still counts for "has ever been trained", which is a different question.
    expect(s.neverTrained).toBe(false);
  });

  it("reports the starred lift's working weight from progression", () => {
    expect(get("Chest").starred).toMatchObject({
      name: "Incline Bench (BB)",
      workingWeight: 130,
      action: "add_weight",
    });
  });

  it("says the weight never moved rather than guessing a date", () => {
    // Three sessions all at 125: it has not moved, which is not the same as having moved
    // a long time ago.
    expect(get("Chest").starred!.lastMoved).toBeNull();
  });

  it("finds when the weight actually last changed", () => {
    const moved = [
      sess("bench", "2026-11-13", 120),
      sess("bench", "2026-11-20", 125),
      sess("bench", "2026-11-27", 125),
    ];
    const s = summariseMuscleGroups({
      exercises: EX, history: moved, progression, today: TODAY, windowWeeks: 4,
    }).find((x) => x.group === "Chest")!;
    expect(s.starred!.lastMoved).toBe("2026-11-20");
  });

  it("does not flag a lift that earned a jump, even at one weight for three sessions", () => {
    expect(get("Chest").stalled).toEqual([]);
  });

  it("does not call a stall that has just broken a stall", () => {
    /*
     * From real data. Lateral Raise sat at 20 lb for six sessions from 1 September, then
     * hit 12 on every set on 22 November and earned 22.5. Both "stalled three months" and
     * "earned a jump" were true, and side by side they read as a contradiction. A stall
     * worth flagging is one that has not broken; lastMoved still carries the long history.
     */
    const stuck = [
      sess("bench", "2026-11-13", 125),
      sess("bench", "2026-11-20", 125),
      sess("bench", "2026-11-27", 125),
    ];
    const held = summariseMuscleGroups({
      exercises: EX, history: stuck, progression: [prog("bench", "add_reps", 125)],
      today: TODAY, windowWeeks: 4,
    }).find((x) => x.group === "Chest")!;
    expect(held.stalled).toContain("Incline Bench (BB)");

    const broken = summariseMuscleGroups({
      exercises: EX, history: stuck, progression: [prog("bench", "add_weight", 130)],
      today: TODAY, windowWeeks: 4,
    }).find((x) => x.group === "Chest")!;
    expect(broken.stalled).toEqual([]);
    expect(broken.earned).toEqual(["Incline Bench (BB)"]);
  });

  it("does not flag two sessions at one weight", () => {
    // Two sessions at the same weight is double progression working as designed, and
    // flagging it would flag the method.
    const two = [sess("bench", "2026-11-20", 125), sess("bench", "2026-11-27", 125)];
    const s = summariseMuscleGroups({
      exercises: EX, history: two, progression, today: TODAY, windowWeeks: 4,
    }).find((x) => x.group === "Chest")!;
    expect(s.stalled).toEqual([]);
  });

  it("does not call a stale clearance an earned increase", () => {
    /*
     * progression reports add_weight for any lift whose last session cleared its range,
     * however long ago. Unfiltered, the real data produced "getting stronger: yes, on 14
     * lifts" — naming lifts last trained three months earlier. True of the computation,
     * useless as a statement.
     */
    const stale = summariseMuscleGroups({
      exercises: EX,
      history: [sess("bench", "2026-09-01", 125)],
      progression: [prog("bench", "add_weight", 130)],
      today: TODAY,
      windowWeeks: 4,
    }).find((x) => x.group === "Chest")!;
    expect(stale.setsInWindow).toBe(0);
    expect(stale.earned).toEqual([]);
    // Still has history, and the starred lift still reports its working weight.
    expect(stale.neverTrained).toBe(false);
    expect(stale.starred!.workingWeight).toBe(130);
  });

  it("lists lifts that earned an increase", () => {
    expect(get("Chest").earned).toEqual(["Incline Bench (BB)"]);
    expect(get("Back").earned).toEqual([]);
  });
});

describe("findNeglectedMuscleGroups", () => {
  const base = summariseMuscleGroups({
    exercises: EX,
    history: [
      sess("bench", "2026-12-01", 125),
      sess("bench", "2026-11-28", 125),
      sess("pulldown", "2026-12-01", 140, 8, 1),
    ],
    progression: [],
    today: TODAY,
    windowWeeks: 4,
  });

  it("distinguishes prescribed-and-never-done from not-programmed", () => {
    const withPlan = findNeglectedMuscleGroups(base, { Core: 3 });
    expect(withPlan.join(" ")).toContain("despite being prescribed 3 times");
    // The fix for the two cases is opposite, so the line has to say which it is.
    expect(withPlan.join(" ")).toContain("make it shorter");

    const withoutPlan = findNeglectedMuscleGroups(base, {});
    expect(withoutPlan.join(" ")).toContain("not being programmed");
  });

  it("gets the singular right", () => {
    expect(findNeglectedMuscleGroups(base, { Core: 1 }).join(" ")).toContain(
      "prescribed 1 time.",
    );
  });

  it("flags a thinly served group against the best-served one", () => {
    // Back has 1 set, Chest has 6. An absolute count says nothing without a comparison.
    const lines = findNeglectedMuscleGroups(base, {});
    expect(lines.some((l) => l.startsWith("Back is thin"))).toBe(true);
  });

  it("says nothing about a group that is being trained properly", () => {
    const lines = findNeglectedMuscleGroups(base, {});
    expect(lines.some((l) => l.startsWith("Chest"))).toBe(false);
  });
});

describe("the representative lift when no anchor is marked", () => {
  /*
   * A planner anchor means "must appear at least twice a week" and is meant for one or two
   * lifts. Marking one per muscle group so the dashboard had something to show turned six
   * anchors into twelve required appearances out of about sixteen slots, and the validator
   * reported four unmet every week. The display needs a representative lift, which the logs
   * answer better than a manual flag.
   */
  const EX2: GroupExercise[] = [
    { id: "bench", name: "Incline Bench (BB)", muscleGroup: "Chest", preference: "favourite" },
    { id: "fly", name: "Cable Fly", muscleGroup: "Chest", preference: "neutral" },
    { id: "plank", name: "Plank", muscleGroup: "Core", preference: "neutral" },
  ];

  it("falls back to the most-trained lift in the group", () => {
    const history = [
      sess("bench", "2026-11-20", 125),
      sess("bench", "2026-11-27", 125),
      sess("fly", "2026-11-27", 95, 12, 1),
    ];
    const chest = summariseMuscleGroups({
      exercises: EX2, history, progression: [prog("bench", "add_weight", 130)],
      today: TODAY, windowWeeks: 4,
    }).find((g) => g.group === "Chest")!;
    // Bench has 6 logged sets against the fly's 1.
    expect(chest.starred?.name).toBe("Incline Bench (BB)");
  });

  it("prefers a marked anchor over the most-trained lift", () => {
    const withAnchor = EX2.map((e) =>
      e.id === "fly" ? { ...e, preference: "anchor" } : e,
    );
    const chest = summariseMuscleGroups({
      exercises: withAnchor,
      history: [sess("bench", "2026-11-27", 125), sess("fly", "2026-11-27", 95, 12, 1)],
      progression: [], today: TODAY, windowWeeks: 4,
    }).find((g) => g.group === "Chest")!;
    expect(chest.starred?.name).toBe("Cable Fly");
  });

  it("still has none for a group that has never been logged", () => {
    const core = summariseMuscleGroups({
      exercises: EX2, history: [sess("bench", "2026-11-27", 125)],
      progression: [], today: TODAY, windowWeeks: 4,
    }).find((g) => g.group === "Core")!;
    expect(core.starred).toBeNull();
    expect(core.neverTrained).toBe(true);
  });
});
