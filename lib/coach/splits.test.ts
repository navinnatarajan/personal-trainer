import { describe, expect, it } from "vitest";
import {
  CAPACITY_FLOOR,
  capacityAdvice,
  capacityVerdict,
  exercisesForBudget,
  recommendSplit,
  spacingAdvice,
  splitAdvice,
  weeklyCapacity,
} from "./splits";

describe("exercisesForBudget", () => {
  it("matches the two anchors the prompt has always stated", () => {
    expect(exercisesForBudget(30)).toBe(4);
    expect(exercisesForBudget(60)).toBe(6);
  });

  it("interpolates rather than bucketing", () => {
    expect(exercisesForBudget(45)).toBe(5);
  });

  it("does not grow past the 60-minute anchor", () => {
    // Six is a session-design limit, not a function of time: a 90-minute session is six
    // exercises with longer rests, not nine.
    expect(exercisesForBudget(90)).toBe(6);
    expect(exercisesForBudget(20)).toBe(4);
  });
});

describe("weeklyCapacity", () => {
  it("gives the figures the plan was argued from", () => {
    expect(weeklyCapacity([30, 30, 30])).toBe(36);
    expect(weeklyCapacity([45, 45, 45])).toBe(45);
    expect(weeklyCapacity([30, 30, 30, 30])).toBe(48);
    expect(weeklyCapacity([30, 30, 60, 60])).toBe(60);
    expect(weeklyCapacity([30, 30, 30, 60, 60])).toBe(72);
  });

  it("is empty for an empty week", () => {
    expect(weeklyCapacity([])).toBe(0);
  });
});

describe("capacityVerdict", () => {
  // The headline finding: three thirty-minute sessions cannot reach the floor.
  it("puts three thirty-minute sessions below the floor", () => {
    expect(capacityVerdict(weeklyCapacity([30, 30, 30]))).toBe("below_floor");
  });

  it("clears the floor once a fourth day or a longer session appears", () => {
    expect(capacityVerdict(weeklyCapacity([30, 30, 30, 30]))).toBe("meets_floor");
    expect(capacityVerdict(weeklyCapacity([30, 60, 60]))).toBe("meets_floor");
  });

  it("is comfortable with four days including the weekend", () => {
    expect(capacityVerdict(weeklyCapacity([30, 30, 60, 60]))).toBe("comfortable");
  });

  it("puts the boundary exactly at the floor", () => {
    expect(capacityVerdict(CAPACITY_FLOOR - 1)).toBe("below_floor");
    expect(capacityVerdict(CAPACITY_FLOOR)).toBe("meets_floor");
  });
});

describe("recommendSplit", () => {
  it("follows the agreed table", () => {
    expect(recommendSplit(3)).toMatchObject({ split: "full_body", frequency: "each muscle 3×" });
    expect(recommendSplit(4)).toMatchObject({ split: "upper_lower", frequency: "each muscle 2×" });
    expect(recommendSplit(6)).toMatchObject({ split: "push_pull_legs" });
  });

  it("clamps rather than returning undefined outside the table", () => {
    expect(recommendSplit(1).split).toBe("full_body");
    expect(recommendSplit(12).split).toBe("push_pull_legs");
    expect(recommendSplit(3.4).split).toBe("full_body");
  });
});

describe("splitAdvice", () => {
  it("says nothing when the choice matches the recommendation", () => {
    expect(splitAdvice("upper_lower", 4)).toBeNull();
    expect(splitAdvice("full_body", 3)).toBeNull();
  });

  // Nothing has been overridden, so there is nothing to warn about.
  it("says nothing when the coach is choosing", () => {
    expect(splitAdvice("coach_decides", 3)).toBeNull();
  });

  // The case that motivated all of this.
  it("names the upper/lower-on-three-days problem with numbers", () => {
    const a = splitAdvice("upper_lower", 3)!;
    expect(a.severity).toBe("caution");
    expect(a.headline).toContain("1.5 sessions");
    expect(a.detail).toContain("Full body would give each muscle 3");
  });

  it("warns that PPL under six days trains everything about once", () => {
    expect(splitAdvice("push_pull_legs", 4)!.headline).toMatch(/about once/);
  });

  it("treats full body on five days as a note, not a caution", () => {
    expect(splitAdvice("full_body", 5)!.severity).toBe("info");
  });
});

describe("capacityAdvice", () => {
  it("says nothing when the week already holds enough", () => {
    expect(capacityAdvice([30, 30, 60, 60])).toBeNull();
  });

  it("names the shortfall rather than saying it is not enough", () => {
    const a = capacityAdvice([30, 30, 30])!;
    expect(a.headline).toContain("36 sets");
    expect(a.headline).toContain("needs 40");
  });

  // Both of the routes out, costed, which is what was asked for.
  it("costs adding a day and lengthening a session", () => {
    const a = capacityAdvice([30, 30, 30], [60, 30])!;
    expect(a.detail).toContain("add one more day → 54");
    expect(a.detail).toContain("move one session to a longer day → 42");
    expect(a.detail).toContain("45 minutes → 45");
  });

  it("still says the split works", () => {
    expect(capacityAdvice([30, 30, 30])!.detail).toContain("split still works");
  });

  it("offers no fixes it cannot cost when nothing else is available", () => {
    const a = capacityAdvice([30, 30, 30], [])!;
    expect(a.detail).not.toContain("add one more day");
    expect(a.detail).toContain("45 minutes");
  });
});

describe("spacingAdvice", () => {
  it("only applies to full body, where every session trains everything", () => {
    expect(spacingAdvice([4, 5, 7], "upper_lower")).toBeNull();
    expect(spacingAdvice([4, 5, 7], "push_pull_legs")).toBeNull();
  });

  it("is quiet when the days are spread", () => {
    expect(spacingAdvice([1, 3, 5], "full_body")).toBeNull();
  });

  // His live week: Thu, Fri, Sun — Thursday and Friday adjacent.
  it("catches the adjacent pair in his actual week", () => {
    const a = spacingAdvice([4, 5, 7], "full_body")!;
    expect(a.headline).toContain("Thu–Fri");
    expect(a.severity).toBe("caution");
  });

  it("catches two adjacent pairs", () => {
    expect(spacingAdvice([5, 6, 7], "full_body")!.headline).toContain("Fri–Sat and Sat–Sun");
  });

  // A naive difference misses this one entirely.
  it("treats Sunday into Monday as adjacent", () => {
    expect(spacingAdvice([7, 1, 3], "full_body")!.headline).toContain("Sun–Mon");
  });

  it("does not call a single day adjacent to itself", () => {
    expect(spacingAdvice([3], "full_body")).toBeNull();
    expect(spacingAdvice([3, 3], "full_body")).toBeNull();
  });
});
