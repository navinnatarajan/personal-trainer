import { describe, expect, it } from "vitest";
import { parseWeight, weightDelta } from "./weight";

describe("parseWeight", () => {
  it("accepts whole and decimal pounds", () => {
    expect(parseWeight("190")).toEqual({ ok: true, lbs: 190 });
    expect(parseWeight("190.5")).toEqual({ ok: true, lbs: 190.5 });
  });

  it("tolerates whitespace and a unit suffix", () => {
    expect(parseWeight("  190 lb ")).toEqual({ ok: true, lbs: 190 });
    expect(parseWeight("190lbs")).toEqual({ ok: true, lbs: 190 });
    expect(parseWeight("190 pounds")).toEqual({ ok: true, lbs: 190 });
  });

  // numeric(5,1) cannot hold more precision, and a write that silently truncates gives
  // back a different number from the one typed.
  it("rounds to the precision the column actually stores", () => {
    expect(parseWeight("190.46").lbs).toBe(190.5);
    expect(parseWeight("190.44").lbs).toBe(190.4);
  });

  it("rejects an empty value", () => {
    expect(parseWeight("")).toMatchObject({ ok: false });
    expect(parseWeight("   ")).toMatchObject({ ok: false });
  });

  // Number("") is 0 and Number("1,5") is NaN; coercing rather than rejecting would log a
  // zero or a blank as though it were a reading.
  it("rejects anything that is not plainly a number", () => {
    for (const bad of ["abc", "19o", "1,5", "--5", "1 9 0", "90kg", "+190", "1e3"]) {
      expect(parseWeight(bad).ok, bad).toBe(false);
    }
  });

  it("rejects implausible values rather than storing them", () => {
    expect(parseWeight("0").ok).toBe(false);
    expect(parseWeight("49.9").ok).toBe(false);
    expect(parseWeight("601").ok).toBe(false);
    expect(parseWeight("50").ok).toBe(true);
    expect(parseWeight("600").ok).toBe(true);
  });

  it("explains the problem rather than just failing", () => {
    expect(parseWeight("abc").error).toMatch(/Numbers only/);
    expect(parseWeight("900").error).toMatch(/between 50 and 600/);
  });
});

describe("weightDelta", () => {
  it("returns null with no previous reading", () => {
    // A dash, not a zero: "no change" and "never weighed before" are different facts.
    expect(weightDelta(190, null)).toBeNull();
  });

  it("reports direction and magnitude", () => {
    expect(weightDelta(191.5, 190)).toEqual({ lbs: 1.5, direction: "up" });
    expect(weightDelta(188, 190)).toEqual({ lbs: 2, direction: "down" });
  });

  it("calls a trivial difference flat", () => {
    // Fifteen weeks at 190.0 is the motivating case: identical readings are flat, and
    // 189.5 to 190.0 should not read as a gain.
    expect(weightDelta(190, 190)).toEqual({ lbs: 0, direction: "flat" });
    expect(weightDelta(190, 190.02)?.direction).toBe("flat");
  });
});
