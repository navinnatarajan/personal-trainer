import { describe, expect, it } from "vitest";
import { draftFor, prefillReps, prefillWeight } from "./prefill";

/*
 * These guard the bug found on the first real gym session: the prescription was rendered
 * as a placeholder rather than a value, so every set had to be retyped by hand before it
 * would tick.
 */
describe("prefillReps", () => {
  it("takes a plain number", () => {
    expect(prefillReps("8")).toBe("8");
    expect(prefillReps("12")).toBe("12");
  });

  it("takes a leading number followed by prose", () => {
    expect(prefillReps("10 per set")).toBe("10");
    expect(prefillReps("8 on every set")).toBe("8");
    expect(prefillReps("40 seconds each hold")).toBe("40");
  });

  // The reason the match is anchored. A loose search for the first digit anywhere reads
  // this as a two-rep target, which is wrong and plausible enough to go unnoticed.
  it("refuses a number that is not the target", () => {
    expect(prefillReps("stop 2 short of failure")).toBe("");
    expect(prefillReps("to failure")).toBe("");
    expect(prefillReps("as many as possible")).toBe("");
  });

  it("handles surrounding whitespace and an empty prescription", () => {
    expect(prefillReps("  9 ")).toBe("9");
    expect(prefillReps("")).toBe("");
  });
});

describe("prefillWeight", () => {
  it("pre-fills a known weight", () => {
    expect(prefillWeight("lb", 140)).toBe("140");
    expect(prefillWeight("lb", 22.5)).toBe("22.5");
  });

  // "find it" is a real prescription for a lift with no history, and a bodyweight
  // movement has no weight to enter. Both must stay empty rather than pre-fill a zero.
  it("pre-fills nothing when there is no weight to pre-fill", () => {
    expect(prefillWeight("lb", null)).toBe("");
    expect(prefillWeight("BW", null)).toBe("");
    expect(prefillWeight("BW", 0)).toBe("");
  });
});

describe("draftFor", () => {
  const ex = { unit: "lb", targetWeight: 140, targetReps: "10 per set" };

  it("falls back to the prescription when nothing has been typed", () => {
    expect(draftFor({}, "a", 1, ex)).toEqual({ weight: "140", reps: "10" });
  });

  // The case that makes this a fallback rather than seeded state: an exercise added
  // mid-session arrives after the drafts map was built, and must still pre-fill.
  it("pre-fills an exercise that was not there when the screen loaded", () => {
    const drafts = { "planned:1": { weight: "125", reps: "8" } };
    expect(draftFor(drafts, "added", 1, ex)).toEqual({ weight: "140", reps: "10" });
  });

  it("returns what was typed, including a deliberate blank", () => {
    const drafts = { "a:1": { weight: "", reps: "7" } };
    expect(draftFor(drafts, "a", 1, ex)).toEqual({ weight: "", reps: "7" });
  });

  it("keeps sets independent of each other", () => {
    const drafts = { "a:2": { weight: "135", reps: "6" } };
    expect(draftFor(drafts, "a", 1, ex)).toEqual({ weight: "140", reps: "10" });
    expect(draftFor(drafts, "a", 2, ex)).toEqual({ weight: "135", reps: "6" });
  });

  it("pre-fills nothing for a prescription that is a sentence", () => {
    const pullUp = { unit: "BW", targetWeight: null, targetReps: "stop 2 short of failure" };
    expect(draftFor({}, "a", 1, pullUp)).toEqual({ weight: "", reps: "" });
  });
});
