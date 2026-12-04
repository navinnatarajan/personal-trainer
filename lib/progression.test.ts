import { describe, expect, it } from "vitest";

import {
  epley1RM,
  hitTopOfRange,
  mostRecentSession,
  parseRepRange,
  progressionState,
  volume,
} from "./progression";
import type { Exercise, ExerciseSession, ExerciseTarget } from "./types";

/** DB shoulder press — the exercise the `Start Here` sheet uses as its worked example. */
const shoulderPress: Exercise = {
  id: "ex-shoulder-press",
  name: "DB Shoulder Press",
  muscleGroup: "Shoulders",
  equipment: "dumbbell",
  unit: "lb",
  incrementLbs: 2.5,
};

const pullup: Exercise = {
  id: "ex-pullup",
  name: "Pull-up",
  muscleGroup: "Back",
  equipment: "bodyweight",
  unit: "BW",
  incrementLbs: 0,
};

const noTarget: ExerciseTarget = {
  exerciseId: shoulderPress.id,
  baselineWeight: 45,
  nextTarget: null,
};

function session(
  reps: number[],
  weightLbs = 45,
  targetReps = "6-8",
  date = new Date("2026-08-24"),
  exerciseId = shoulderPress.id,
  representative = true,
): ExerciseSession {
  return {
    exerciseId,
    date,
    targetReps,
    representative,
    position: null,
    restSec: null,
    sets: reps.map((r, i) => ({
      setNumber: i + 1,
      weightLbs,
      reps: r,
      rir: null,
    })),
  };
}

describe("parseRepRange", () => {
  it("parses a range", () => {
    expect(parseRepRange("6-8")).toEqual({ bottom: 6, top: 8, openEnded: false });
  });

  it("parses an exact count", () => {
    expect(parseRepRange("8")).toEqual({ bottom: 8, top: 8, openEnded: false });
  });

  it("parses an open-ended target, treating the number as the bar to clear", () => {
    expect(parseRepRange("10+")).toEqual({ bottom: 10, top: 10, openEnded: true });
  });

  it("tolerates whitespace", () => {
    expect(parseRepRange(" 6 - 8 ")).toEqual({ bottom: 6, top: 8, openEnded: false });
  });

  it("throws rather than guess at a malformed range", () => {
    expect(() => parseRepRange("eight")).toThrow(/Unrecognised rep range/);
    expect(() => parseRepRange("")).toThrow(/Unrecognised rep range/);
  });

  it("throws on reversed bounds", () => {
    expect(() => parseRepRange("8-6")).toThrow(/bounds reversed/);
  });
});

describe("spreadsheet formulas", () => {
  // Both asserted against values the original spreadsheet computed itself.
  it("matches the sheet's Est 1RM (Epley)", () => {
    expect(epley1RM(115, 8)).toBeCloseTo(145.7, 1);
    expect(epley1RM(45, 8)).toBeCloseTo(57.0, 1);
    expect(epley1RM(115, 7)).toBeCloseTo(141.8, 1);
  });

  it("matches the sheet's volume", () => {
    expect(volume(115, 8)).toBe(920);
    expect(volume(115, 7)).toBe(805);
    expect(volume(45, 8)).toBe(360);
  });
});

describe("hitTopOfRange", () => {
  it("is true when every set reached the top", () => {
    expect(hitTopOfRange([{ reps: 8 }, { reps: 8 }, { reps: 8 }], 8)).toBe(true);
  });

  it("is true when sets exceeded the top", () => {
    expect(hitTopOfRange([{ reps: 9 }, { reps: 8 }], 8)).toBe(true);
  });

  it("is false when any single set fell short", () => {
    expect(hitTopOfRange([{ reps: 8 }, { reps: 8 }, { reps: 7 }], 8)).toBe(false);
  });

  it("is false for unreported reps, so incomplete logging never earns a jump", () => {
    expect(hitTopOfRange([{ reps: 8 }, { reps: 8 }, { reps: null }], 8)).toBe(false);
  });

  it("is false with no sets at all", () => {
    expect(hitTopOfRange([], 8)).toBe(false);
  });
});

describe("progressionState — the Start Here worked example", () => {
  // "Shoulder press 45 lbs at 8/7/6 -> stay at 45 until you get 8/8/8 -> then 47.5."
  it("holds weight at 8/7/6 and asks for reps", () => {
    const state = progressionState([session([8, 7, 6])], shoulderPress, noTarget);
    expect(state.action).toBe("add_reps");
    expect(state.nextWeight).toBe(45);
    expect(state.reason).toMatch(/8\/7\/6/);
  });

  it("adds the smallest increment at 8/8/8", () => {
    const state = progressionState([session([8, 8, 8])], shoulderPress, noTarget);
    expect(state.action).toBe("add_weight");
    expect(state.nextWeight).toBe(47.5);
  });

  it("does not progress when only the last set falls short", () => {
    const state = progressionState([session([8, 8, 7])], shoulderPress, noTarget);
    expect(state.action).toBe("add_reps");
    expect(state.nextWeight).toBe(45);
  });

  it("keeps the prescribed rep range when adding weight", () => {
    const state = progressionState([session([8, 8, 8])], shoulderPress, noTarget);
    expect(state.nextTargetReps).toBe("6-8");
  });
});

describe("progressionState — other cases", () => {
  it("establishes a baseline when there is no history", () => {
    const state = progressionState([], shoulderPress, noTarget);
    expect(state.action).toBe("establish_baseline");
    expect(state.nextWeight).toBe(45);
  });

  it("handles no history and no baseline without inventing a weight", () => {
    const state = progressionState([], shoulderPress, {
      exerciseId: shoulderPress.id,
      baselineWeight: null,
      nextTarget: null,
    });
    expect(state.action).toBe("establish_baseline");
    expect(state.nextWeight).toBe(0);
    expect(state.reason).toMatch(/reps in reserve/);
  });

  it("holds the weight when a set's reps went unreported", () => {
    // The real case from the source data: "set 3 done but rep count not reported".
    // Progressing here would prescribe a weight that was never confirmed.
    const history: ExerciseSession[] = [
      {
        exerciseId: shoulderPress.id,
        date: new Date("2026-08-24"),
        targetReps: "8",
        representative: true,
        position: null,
        restSec: null,
        sets: [
          { setNumber: 1, weightLbs: 45, reps: 8, rir: 1 },
          { setNumber: 2, weightLbs: 45, reps: 8, rir: 1 },
          { setNumber: 3, weightLbs: 45, reps: null, rir: null },
        ],
      },
    ];
    const state = progressionState(history, shoulderPress, noTarget);
    expect(state.action).toBe("add_reps");
    expect(state.nextWeight).toBe(45);
  });

  it("never adds weight to a bodyweight exercise", () => {
    const cleared = progressionState(
      [session([12, 12, 12], 0, "10+", new Date("2026-08-24"), pullup.id)],
      pullup,
      { exerciseId: pullup.id, baselineWeight: null, nextTarget: null },
    );
    expect(cleared.action).toBe("add_reps");
    expect(cleared.nextWeight).toBe(0);
    expect(cleared.reason).toMatch(/no weight to add/);
  });

  it("clears an open-ended target when every set meets the floor", () => {
    const state = progressionState(
      [session([10, 10, 10], 17.5, "10+")],
      shoulderPress,
      noTarget,
    );
    expect(state.action).toBe("add_weight");
    expect(state.nextWeight).toBe(20);
  });

  it("uses the most recent session, not the first or the best", () => {
    const history = [
      session([8, 8, 8], 45, "6-8", new Date("2026-08-17")), // older, cleared
      session([6, 6, 5], 47.5, "6-8", new Date("2026-08-24")), // newer, did not clear
    ];
    const state = progressionState(history, shoulderPress, noTarget);
    expect(state.action).toBe("add_reps");
    expect(state.nextWeight).toBe(47.5);
  });

  it("ignores other exercises' history", () => {
    const history = [
      session([8, 8, 8], 100, "6-8", new Date("2026-08-24"), "ex-something-else"),
    ];
    const state = progressionState(history, shoulderPress, noTarget);
    expect(state.action).toBe("establish_baseline");
  });
});

describe("mostRecentSession", () => {
  it("returns undefined when there is no history for the exercise", () => {
    expect(mostRecentSession([], shoulderPress.id)).toBeUndefined();
  });

  it("skips sessions with no sets logged", () => {
    const empty: ExerciseSession = {
      exerciseId: shoulderPress.id,
      date: new Date("2026-08-31"),
      representative: true,
      position: null,
      restSec: null,
      targetReps: "6-8",
      sets: [],
    };
    const real = session([8, 8, 8], 45, "6-8", new Date("2026-08-24"));
    expect(mostRecentSession([empty, real], shoulderPress.id)).toBe(real);
  });
});

describe("an unrepresentative session is not the reference", () => {
  /*
   * This is the 3 December bug. He earned 130 lb on incline bench on 20 November, then
   * trained at 115 lb on 3 December as a first session back after illness. Progression
   * read the most recent session unconditionally and reported "stay at 115 until every
   * set reaches 10" — a deliberate deload became the working weight, costing 15 lb.
   */
  const earned = session([8, 8, 8, 8], 125, "8", new Date("2026-11-20"));
  const deload = session([10, 10, 8], 115, "10", new Date("2026-12-03"), shoulderPress.id, false);

  it("progresses from the last real session, not the deload", () => {
    const p = progressionState([earned, deload], shoulderPress, noTarget);
    expect(p.action).toBe("add_weight");
    // Derived from the fixture rather than hardcoded: this models the incline bench case,
    // but the fixture is a dumbbell press with a 2.5 lb increment, and writing the real
    // bench's 130 here asserts the wrong exercise's jump.
    expect(p.nextWeight).toBe(125 + shoulderPress.incrementLbs);
  });

  it("would be dragged down to the deload if the flag were ignored", () => {
    // The counter-test: the same two sessions with the deload marked representative is
    // the old behaviour, and must still hold at 115. Without this, the test above would
    // pass for the wrong reason — such as the dates being read in the wrong order.
    const asNormal = { ...deload, representative: true };
    const p = progressionState([earned, asNormal], shoulderPress, noTarget);
    expect(p.action).toBe("add_reps");
    expect(p.nextWeight).toBe(115);
  });

  it("falls back to an unrepresentative session when it is the only history", () => {
    // Prescribing from a light session is wrong; treating a lift with history as though
    // it had none is worse.
    const p = progressionState([deload], shoulderPress, noTarget);
    expect(p.action).toBe("add_reps");
    expect(p.nextWeight).toBe(115);
  });

  it("picks the latest representative session, not merely the first one found", () => {
    const older = session([8, 8, 8, 8], 120, "8", new Date("2026-11-13"));
    const p = progressionState([older, earned, deload], shoulderPress, noTarget);
    expect(p.nextWeight).toBe(125 + shoulderPress.incrementLbs);
  });
});

describe("an unrepresentative session still counts where it was not light", () => {
  /*
   * The second half of the 3 December case. That session was marked unrepresentative
   * because it was the first one back after illness, and the bench in it was 115 lb
   * against 125 earned eleven days before. But the curls in the same session were 20 lb
   * for 10/10/10 against a previous 10/8/8 at the same 20 lb — not light at all, and a
   * genuine progression. Discarding the whole session threw that away.
   *
   * The rule is therefore "an unrepresentative session must not lower the reference",
   * not "ignore it".
   */
  const prior = session([10, 8, 8], 20, "10", new Date("2026-11-22"));
  const sameWeightBetter = session(
    [10, 10, 10], 20, "10", new Date("2026-12-03"), shoulderPress.id, false,
  );

  it("counts a lift that matched its weight and beat its reps", () => {
    const p = progressionState([prior, sameWeightBetter], shoulderPress, noTarget);
    expect(p.action).toBe("add_weight");
    expect(p.nextWeight).toBe(20 + shoulderPress.incrementLbs);
  });

  it("counts a lift that went heavier in an otherwise easy session", () => {
    const heavier = session([10, 10, 10], 25, "10", new Date("2026-12-03"), shoulderPress.id, false);
    const p = progressionState([prior, heavier], shoulderPress, noTarget);
    expect(p.nextWeight).toBe(25 + shoulderPress.incrementLbs);
  });

  it("still refuses to let a genuinely lighter session lower the reference", () => {
    const lighter = session([10, 10, 8], 15, "10", new Date("2026-12-03"), shoulderPress.id, false);
    const p = progressionState([prior, lighter], shoulderPress, noTarget);
    // Falls back to 22 Nov: 10/8/8 did not clear, so it holds at 20 rather than 15.
    expect(p.action).toBe("add_reps");
    expect(p.nextWeight).toBe(20);
  });
});
