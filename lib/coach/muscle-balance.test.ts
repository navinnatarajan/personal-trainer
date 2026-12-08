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

describe("the starting baseline on the starred lift", () => {
  const run = (sessions: ExerciseSession[], progression: ProgressionState[] = []) =>
    summariseMuscleGroups({
      exercises: EX,
      history: sessions,
      progression,
      today: TODAY,
      windowWeeks: 4,
    }).find((g) => g.group === "Chest")!.starred!;

  it("takes the first session ever, not the first in the review window", () => {
    const st = run([
      sess("bench", "2026-08-24", 100),
      sess("bench", "2026-11-20", 130),
      sess("bench", "2026-11-27", 140),
    ]);
    expect(st.startWeight).toBe(100);
    expect(st.startDate).toBe("2026-08-24");
    expect(st.gainLbs).toBe(40);
    expect(st.sessions).toBe(3);
  });

  it("orders by date, not by the order rows arrive in", () => {
    const st = run([
      sess("bench", "2026-11-27", 140),
      sess("bench", "2026-08-24", 100),
    ]);
    expect(st.startWeight).toBe(100);
    expect(st.gainLbs).toBe(40);
  });

  // The gain has to be what was lifted, not what was prescribed. Crediting a prescription
  // would show progress for a session that has not happened.
  it("measures the gain against the last weight performed, not the next target", () => {
    const st = run(
      [sess("bench", "2026-08-24", 100), sess("bench", "2026-11-27", 140)],
      [prog("bench", "add_weight", 145)],
    );
    expect(st.workingWeight).toBe(145);
    expect(st.gainLbs).toBe(40);
  });

  it("reports zero for a lift that has never moved, not null", () => {
    const st = run([sess("bench", "2026-08-24", 100), sess("bench", "2026-11-27", 100)]);
    expect(st.gainLbs).toBe(0);
    expect(st.lastMoved).toBeNull();
  });

  // Coming back lighter after a layoff is true, and a screen that hid it would be lying
  // about the thing it exists to show.
  it("reports a loss rather than hiding it", () => {
    const st = run([sess("bench", "2026-08-24", 140), sess("bench", "2026-11-27", 120)]);
    expect(st.gainLbs).toBe(-20);
  });

  it("gives a single-session lift a baseline equal to itself, and says it is one session", () => {
    const st = run([sess("bench", "2026-11-27", 115)]);
    expect(st.startWeight).toBe(115);
    expect(st.gainLbs).toBe(0);
    expect(st.sessions).toBe(1);
  });

  // A marked anchor survives having no history, because naming the lift to go and find is
  // more useful than an empty card. The baseline is what goes null, not the lift.
  it("keeps the lift but nulls the baseline when it has no history", () => {
    const got = summariseMuscleGroups({
      exercises: EX,
      history: [sess("pulldown", "2026-11-27", 140)],
      progression: [],
      today: TODAY,
      windowWeeks: 4,
    }).find((g) => g.group === "Chest")!;
    expect(got.neverTrained).toBe(true);
    expect(got.starred!.name).toBe("Incline Bench (BB)");
    expect(got.starred!.startWeight).toBeNull();
    expect(got.starred!.startDate).toBeNull();
    expect(got.starred!.gainLbs).toBeNull();
    expect(got.starred!.sessions).toBe(0);
  });
});

describe("the peak and the series, which stop a layoff reading as a failure", () => {
  // The real Lat Pulldown history, which is why this exists: a bare start-to-now delta
  // reports -5 on a lift that was rebuilt from 120 to 140 in three weeks.
  const real = [145, 150, 150, 155, 120, 140, 140, 140];
  const dates = [
    "2026-08-25", "2026-08-31", "2026-09-05", "2026-09-08",
    "2026-09-21", "2026-11-18", "2026-11-22", "2026-12-04",
  ];
  const st = summariseMuscleGroups({
    exercises: EX,
    history: real.map((w, i) => sess("bench", dates[i], w)),
    progression: [],
    today: TODAY,
    windowWeeks: 4,
  }).find((g) => g.group === "Chest")!.starred!;

  it("keeps the peak, which the delta alone would hide", () => {
    expect(st.startWeight).toBe(145);
    expect(st.latestWeight).toBe(140);
    expect(st.gainLbs).toBe(-5);
    expect(st.peakWeight).toBe(155);
  });

  it("returns the series oldest first, so a chart of it reads left to right", () => {
    expect(st.series.map((x) => x.weight)).toEqual(real);
    expect(st.series[0].date).toBe("2026-08-25");
    expect(st.series.at(-1)!.date).toBe("2026-12-04");
  });

  it("gives an empty series and null peak for a lift never performed", () => {
    const none = summariseMuscleGroups({
      exercises: EX,
      history: [],
      progression: [],
      today: TODAY,
      windowWeeks: 4,
    }).find((g) => g.group === "Chest")!.starred!;
    expect(none.series).toEqual([]);
    expect(none.peakWeight).toBeNull();
    expect(none.latestWeight).toBeNull();
  });
});

describe("every lift in a group, for the picker", () => {
  const history = [
    sess("bench", "2026-08-24", 115),
    sess("bench", "2026-11-27", 125),
    sess("fly", "2026-09-01", 50),
    sess("fly", "2026-11-20", 60),
    sess("fly", "2026-11-28", 60),
  ];
  const chest = () =>
    summariseMuscleGroups({
      exercises: EX,
      history,
      progression: [],
      today: TODAY,
      windowWeeks: 4,
    }).find((g) => g.group === "Chest")!;

  it("puts the representative lift first, whatever its volume", () => {
    // Cable Fly has more sets; Incline Bench is the marked anchor and leads anyway,
    // because it is the one the row's summary line is about.
    const got = chest();
    expect(got.lifts.map((l) => l.name)).toEqual(["Incline Bench (BB)", "Cable Fly"]);
    expect(got.starred!.name).toBe("Incline Bench (BB)");
  });

  it("gives each lift its own series and baseline", () => {
    const [bench, fly] = chest().lifts;
    expect(bench.series.map((x) => x.weight)).toEqual([115, 125]);
    expect(bench.startWeight).toBe(115);
    expect(bench.gainLbs).toBe(10);
    expect(fly.series.map((x) => x.weight)).toEqual([50, 60, 60]);
    expect(fly.startWeight).toBe(50);
    expect(fly.gainLbs).toBe(10);
  });

  it("omits a lift that has never been performed", () => {
    // A picker option with no line behind it is a dead option.
    const names = chest().lifts.map((l) => l.name);
    expect(names).not.toContain("Chest Press (Hammer)");
    expect(chest().lifts.every((l) => l.series.length > 0)).toBe(true);
  });

  it("is empty for a group with no history at all", () => {
    const core = summariseMuscleGroups({
      exercises: EX,
      history,
      progression: [],
      today: TODAY,
      windowWeeks: 4,
    }).find((g) => g.group === "Core")!;
    expect(core.lifts).toEqual([]);
    expect(core.neverTrained).toBe(true);
  });
});
