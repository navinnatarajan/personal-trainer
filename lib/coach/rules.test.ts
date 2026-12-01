import { describe, expect, it } from "vitest";

import { defaultPriority, renderRules, type CoachingRule } from "./rules";

function rule(over: Partial<CoachingRule> = {}): CoachingRule {
  return {
    id: "r1",
    rule: "Hold tricep pushdown at 40-45 and progress by reps, never load.",
    rationale: "It follows machine extensions, so its number is fatigue rather than strength.",
    origin: "observed",
    status: "active",
    exerciseName: null,
    sourceWeek: 12,
    priority: 0,
    createdAt: "2026-11-20T00:00:00Z",
    lastSeenAt: null,
    ...over,
  };
}

describe("defaultPriority", () => {
  // The athlete's report outranks the model — in fourteen weeks of real coaching the
  // athlete was right in every disagreement about their own body or their own gym.
  it("ranks a correction above a stated preference above an observation", () => {
    expect(defaultPriority("correction")).toBeGreaterThan(defaultPriority("stated"));
    expect(defaultPriority("stated")).toBeGreaterThan(defaultPriority("observed"));
  });
});

describe("renderRules", () => {
  it("renders nothing when there are no rules", () => {
    expect(renderRules([])).toBe("");
  });

  it("includes the rationale, not just the rule", () => {
    // A rule without its reasoning cannot be re-judged later, and gets applied blindly.
    const out = renderRules([rule()]);
    expect(out).toContain("progress by reps");
    expect(out).toContain("fatigue rather than strength");
  });

  it("groups by origin so corrections read as corrections", () => {
    const out = renderRules([
      rule({ id: "a", origin: "correction", rule: "Never schedule leg press the day after PT." }),
      rule({ id: "b", origin: "observed" }),
      rule({ id: "c", origin: "stated", rule: "Straight sets only, never supersets." }),
    ]);
    const correctionAt = out.indexOf("corrected you");
    const statedAt = out.indexOf("told you these directly");
    const observedAt = out.indexOf("worked these out");
    expect(correctionAt).toBeGreaterThan(-1);
    // Corrections first: they carry the most authority and should frame the rest.
    expect(correctionAt).toBeLessThan(statedAt);
    expect(statedAt).toBeLessThan(observedAt);
  });

  it("omits a group that has no rules rather than printing an empty heading", () => {
    const out = renderRules([rule({ origin: "observed" })]);
    expect(out).not.toContain("corrected you");
    expect(out).not.toContain("told you these directly");
  });

  it("scopes a rule to its exercise when it has one", () => {
    const out = renderRules([rule({ exerciseName: "Tricep Pushdown (Flat Bar)" })]);
    expect(out).toContain("[Tricep Pushdown (Flat Bar)]");
  });

  it("leaves a programme-wide rule unscoped", () => {
    const out = renderRules([rule({ exerciseName: null })]);
    expect(out).not.toContain("[null]");
    expect(out).not.toContain("[]");
  });

  it("says the rules outrank general instinct", () => {
    // Without this the model treats them as context rather than as authority.
    expect(renderRules([rule()])).toMatch(/outrank/i);
  });
});
