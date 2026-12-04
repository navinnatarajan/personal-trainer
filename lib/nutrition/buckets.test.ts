import { describe, expect, it } from "vitest";
import {
  bmrKcal,
  calorieBucketFor,
  calorieOptions,
  calorieTarget,
  proteinBucketFor,
  proteinOptions,
  proteinTargetG,
} from "./buckets";

describe("protein buckets", () => {
  // The thresholds exist to match a stated intuition, so the test states it: with a 190 g
  // target, 160 g is "still good" and 100 g is not.
  it("agrees with the judgement the thresholds were chosen from", () => {
    expect(proteinBucketFor(160, 190)).toBe("solid");
    expect(proteinBucketFor(100, 190)).toBe("missed");
  });

  it("labels every button in grams, never a percentage", () => {
    for (const o of proteinOptions(190)) {
      expect(o.range).toContain(" g");
      expect(o.range).not.toContain("%");
    }
  });

  it("produces ranges that touch without overlapping", () => {
    const [hit, solid, low, missed] = proteinOptions(190);
    expect(hit.range).toBe("190 g or more");
    expect(solid.range).toBe("150-189 g");
    expect(low.range).toBe("115-149 g");
    expect(missed.range).toBe("under 115 g");
  });

  it("classifies the boundaries themselves", () => {
    expect(proteinBucketFor(190, 190)).toBe("hit");
    expect(proteinBucketFor(191, 190)).toBe("hit");
    expect(proteinBucketFor(152, 190)).toBe("solid");
    expect(proteinBucketFor(114, 190)).toBe("low");
    expect(proteinBucketFor(113, 190)).toBe("missed");
    expect(proteinBucketFor(0, 190)).toBe("missed");
  });

  it("scales to a different target rather than hardcoding one body weight", () => {
    const o = proteinOptions(120);
    expect(o[0].range).toBe("120 g or more");
    expect(proteinBucketFor(100, 120)).toBe("solid");
  });

  it("does not divide by a zero target", () => {
    expect(proteinBucketFor(100, 0)).toBe("missed");
  });
});

describe("calorie buckets", () => {
  it("is directional, with the target in the middle", () => {
    expect(calorieBucketFor(2600, 2600)).toBe("on_target");
    expect(calorieBucketFor(2350, 2600)).toBe("under");
    expect(calorieBucketFor(2850, 2600)).toBe("over");
  });

  it("treats the tolerance band as on target", () => {
    expect(calorieBucketFor(2400, 2600)).toBe("on_target");
    expect(calorieBucketFor(2800, 2600)).toBe("on_target");
    expect(calorieBucketFor(2399, 2600)).toBe("under");
    expect(calorieBucketFor(2801, 2600)).toBe("over");
  });

  it("labels buttons in kcal", () => {
    const o = calorieOptions(2600);
    expect(o.map((x) => x.range)).toEqual(["below 2400", "2400-2800", "above 2800"]);
  });
});

describe("targets from a profile", () => {
  it("matches the worked figure for his actual stats", () => {
    const bmr = bmrKcal({
      weightLbs: 190, heightIn: 75, birthYear: 1991, sex: "male", asOfYear: 2026,
    });
    expect(bmr).toBe(1882);
    expect(proteinTargetG(190)).toBe(190);
    expect(calorieTarget(bmr, "rest")).toEqual({ maintenance: 2450, target: 2200 });
    expect(calorieTarget(bmr, "gym")).toEqual({ maintenance: 2750, target: 2600 });
    expect(calorieTarget(bmr, "sport")).toEqual({ maintenance: 3100, target: 3000 });
  });

  it("gives every day type a target above the one below it", () => {
    const bmr = 1882;
    const rest = calorieTarget(bmr, "rest")!;
    const gym = calorieTarget(bmr, "gym")!;
    const sport = calorieTarget(bmr, "sport")!;
    expect(gym.target).toBeGreaterThan(rest.target);
    expect(sport.target).toBeGreaterThan(gym.target);
    // And every target sits under its own maintenance, or it is not a deficit.
    for (const d of [rest, gym, sport]) {
      expect(d.target).toBeLessThan(d.maintenance);
    }
  });

  // Returning null rather than a population average: a number presented as this person's
  // maintenance has to actually be derived from this person.
  it("returns null rather than guessing when the profile is incomplete", () => {
    const base = { weightLbs: 190, heightIn: 75, birthYear: 1991, sex: "male", asOfYear: 2026 };
    expect(bmrKcal({ ...base, weightLbs: null })).toBeNull();
    expect(bmrKcal({ ...base, heightIn: null })).toBeNull();
    expect(bmrKcal({ ...base, birthYear: null })).toBeNull();
    expect(bmrKcal({ ...base, sex: "prefer_not_to_say" })).toBeNull();
    expect(calorieTarget(null, "gym")).toBeNull();
    expect(proteinTargetG(null)).toBeNull();
  });

  it("handles the female constant", () => {
    const f = bmrKcal({
      weightLbs: 140, heightIn: 65, birthYear: 1991, sex: "female", asOfYear: 2026,
    });
    // 63.5 kg, 165.1 cm, age 35: 635 + 1031.9 - 175 - 161.
    expect(f).toBe(1331);
  });
});
