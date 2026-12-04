import { describe, expect, it } from "vitest";
import { isTone, spokenRecap, toneInstruction, type RecapFacts } from "./tone";

const base: RecapFacts = { sets: 6, minutes: 29, budgetMin: 30, hitTarget: [], skipped: [] };

describe("isTone", () => {
  it("accepts the two tones and rejects anything else", () => {
    expect(isTone("professional")).toBe(true);
    expect(isTone("sassy")).toBe(true);
    // The two that were floated and deliberately not built, plus the shapes a bad row
    // from the database could take.
    expect(isTone("tough gym bro")).toBe(false);
    expect(isTone(null)).toBe(false);
    expect(isTone(undefined)).toBe(false);
  });
});

describe("toneInstruction", () => {
  // The guard rails are the whole reason a sassy voice is safe to ship: the voice must
  // never be able to move a number or make light of an injury.
  it("forbids the sassy voice from changing numbers or mocking constraints", () => {
    const t = toneInstruction("sassy");
    expect(t).toContain("Never alter a number");
    expect(t).toMatch(/Never mock an injury/);
    expect(t).toContain("drop the edge");
  });

  it("tells the professional voice to drop motivational framing", () => {
    expect(toneInstruction("professional")).toContain("No hype");
  });
});

describe("spokenRecap", () => {
  it("reports sets and time inside budget", () => {
    expect(spokenRecap("professional", base)).toContain("6 sets logged in 29 minutes");
    expect(spokenRecap("professional", base)).toContain("inside your 30");
  });

  it("says how far over budget, not just that it was over", () => {
    const over = { ...base, minutes: 41 };
    expect(spokenRecap("professional", over)).toContain("11 over budget");
  });

  it("handles a session with no budget", () => {
    const none = { ...base, budgetMin: null };
    expect(spokenRecap("professional", none)).toContain("29 minutes");
    expect(spokenRecap("professional", none)).not.toContain("budget");
  });

  it("lists earned increases and skipped work", () => {
    const f = { ...base, hitTarget: ["Incline DB Curl"], skipped: ["Leg Press", "Cable Row"] };
    const p = spokenRecap("professional", f);
    expect(p).toContain("Incline DB Curl hit the target on every set");
    expect(p).toContain("Leg Press and Cable Row");
  });

  it("says something useful when nothing happened either way", () => {
    expect(spokenRecap("professional", base)).toContain("nothing reached the top");
    expect(spokenRecap("sassy", base)).toContain("That is most sessions");
  });

  // Spoken aloud: a list read with an Oxford comma pauses in the wrong place.
  it("joins lists for the ear", () => {
    const f = { ...base, hitTarget: ["A", "B", "C"] };
    expect(spokenRecap("professional", f)).toContain("A, B and C");
  });

  it("differs by tone without dropping the facts", () => {
    const f = { ...base, hitTarget: ["Leg Press"] };
    for (const tone of ["professional", "sassy"] as const) {
      expect(spokenRecap(tone, f)).toContain("Leg Press");
      expect(spokenRecap(tone, f)).toContain("6 sets");
    }
    expect(spokenRecap("sassy", f)).not.toEqual(spokenRecap("professional", f));
  });
});
