import { describe, expect, it } from "vitest";

import {
  parseWeeklyDays,
  resolveAvailability,
  sessionsThisWeek,
} from "./weekly-availability";

const standing = [
  { dow: 1, canTrain: true, durationMin: 30 },
  { dow: 2, canTrain: false, durationMin: null },
  { dow: 4, canTrain: true, durationMin: 30 },
  { dow: 6, canTrain: true, durationMin: 90 },
];

describe("parseWeeklyDays", () => {
  it("returns null for anything that is not an override", () => {
    for (const raw of [null, undefined, {}, { days: null }, { days: "mon" }, 7, "x"]) {
      expect(parseWeeklyDays(raw)).toBeNull();
    }
  });

  // The distinction the whole module rests on: an override saying "no training this week"
  // is a real answer, and must not collapse into "no override, use the standing days".
  it("distinguishes an empty override from an absent one", () => {
    expect(parseWeeklyDays({ days: [] })).toEqual([]);
    expect(parseWeeklyDays({})).toBeNull();
  });

  it("keeps valid days and drops junk entries", () => {
    const got = parseWeeklyDays({
      days: [
        { dow: 1, canTrain: true, durationMin: 45 },
        { dow: 9, canTrain: true, durationMin: 45 },
        { dow: 2.5, canTrain: true, durationMin: 45 },
        "nope",
        null,
        { canTrain: true },
      ],
    });
    expect(got).toEqual([{ dow: 1, canTrain: true, durationMin: 45 }]);
  });

  it("drops an implausible duration rather than clamping it to a number nobody chose", () => {
    expect(parseWeeklyDays({ days: [{ dow: 3, canTrain: true, durationMin: 9000 }] })).toEqual([
      { dow: 3, canTrain: true, durationMin: null },
    ]);
    expect(parseWeeklyDays({ days: [{ dow: 3, canTrain: true, durationMin: 2 }] })).toEqual([
      { dow: 3, canTrain: true, durationMin: null },
    ]);
  });

  // Only `true` counts, so a malformed or absent flag cannot accidentally add a training
  // day. The duration survives on purpose: toggling a day off and back on in the UI must
  // not silently lose the length that was set.
  it("treats a missing canTrain as false, and keeps the duration anyway", () => {
    expect(parseWeeklyDays({ days: [{ dow: 3, durationMin: 45 }] })).toEqual([
      { dow: 3, canTrain: false, durationMin: 45 },
    ]);
    expect(parseWeeklyDays({ days: [{ dow: 3, canTrain: "yes", durationMin: 45 }] })).toEqual([
      { dow: 3, canTrain: false, durationMin: 45 },
    ]);
  });

  it("ignores a duplicated day rather than counting it twice", () => {
    const got = parseWeeklyDays({
      days: [
        { dow: 1, canTrain: true, durationMin: 30 },
        { dow: 1, canTrain: true, durationMin: 90 },
      ],
    });
    expect(got).toHaveLength(1);
    expect(got![0].durationMin).toBe(30);
  });
});

describe("resolveAvailability", () => {
  it("uses the standing preference when there is no override", () => {
    const got = resolveAvailability({ standing, weekly: null });
    expect(got.overridden).toBe(false);
    expect(got.days).toEqual([
      { dow: 1, durationMin: 30 },
      { dow: 4, durationMin: 30 },
      { dow: 6, durationMin: 90 },
    ]);
  });

  it("replaces the standing days entirely when overridden", () => {
    const got = resolveAvailability({
      standing,
      weekly: [
        { dow: 2, canTrain: true, durationMin: 40 },
        { dow: 4, canTrain: true, durationMin: 40 },
      ],
    });
    expect(got.overridden).toBe(true);
    // Saturday was standing-available and is gone: the override is a replacement, not a
    // merge. Merging would make it impossible to say "not this Saturday".
    expect(got.days).toEqual([
      { dow: 2, durationMin: 40 },
      { dow: 4, durationMin: 40 },
    ]);
  });

  it("honours an override with nothing in it", () => {
    const got = resolveAvailability({ standing, weekly: [] });
    expect(got).toEqual({ days: [], overridden: true });
  });

  it("sorts by weekday whatever order they arrive in", () => {
    const got = resolveAvailability({
      standing: [],
      weekly: [
        { dow: 6, canTrain: true, durationMin: 60 },
        { dow: 2, canTrain: true, durationMin: 60 },
      ],
    });
    expect(got.days.map((d) => d.dow)).toEqual([2, 6]);
  });
});

describe("sessionsThisWeek", () => {
  it("takes the lower of the commitment and what the week allows", () => {
    expect(sessionsThisWeek(4, 2)).toBe(2);
    expect(sessionsThisWeek(2, 5)).toBe(2);
  });

  it("falls back to the day count when nothing was committed to", () => {
    expect(sessionsThisWeek(null, 3)).toBe(3);
    expect(sessionsThisWeek(null, 0)).toBeNull();
  });

  it("returns zero for a week with no days, rather than the commitment", () => {
    expect(sessionsThisWeek(4, 0)).toBe(0);
  });
});
