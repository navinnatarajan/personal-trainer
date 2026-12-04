import { describe, expect, it } from "vitest";
import { isTone, toneInstruction } from "./tone";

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
