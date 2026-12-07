import { describe, expect, it } from "vitest";

import {
  parseWeeklyDays,
  resolveAvailability,
  sessionsThisWeek,
} from "./weekly-availability";

const standing = [
  { dow: 1, canTrain: true, durationMin: 30, activities: [] },
  { dow: 2, canTrain: false, durationMin: null },
  { dow: 4, canTrain: true, durationMin: 30, activities: [] },
  { dow: 6, canTrain: true, durationMin: 90, activities: [] },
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
        { dow: 1, canTrain: true, durationMin: 45, activities: [] },
        { dow: 9, canTrain: true, durationMin: 45, activities: [] },
        { dow: 2.5, canTrain: true, durationMin: 45 },
        "nope",
        null,
        { canTrain: true },
      ],
    });
    expect(got).toEqual([{ dow: 1, canTrain: true, durationMin: 45, activities: [] }]);
  });

  it("drops an implausible duration rather than clamping it to a number nobody chose", () => {
    expect(parseWeeklyDays({ days: [{ dow: 3, canTrain: true, durationMin: 9000, activities: [] }] })).toEqual([
      { dow: 3, canTrain: true, durationMin: null, activities: [] },
    ]);
    expect(parseWeeklyDays({ days: [{ dow: 3, canTrain: true, durationMin: 2, activities: [] }] })).toEqual([
      { dow: 3, canTrain: true, durationMin: null, activities: [] },
    ]);
  });

  // Only `true` counts, so a malformed or absent flag cannot accidentally add a training
  // day. The duration survives on purpose: toggling a day off and back on in the UI must
  // not silently lose the length that was set.
  it("treats a missing canTrain as false, and keeps the duration anyway", () => {
    expect(parseWeeklyDays({ days: [{ dow: 3, durationMin: 45 }] })).toEqual([
      { dow: 3, canTrain: false, durationMin: 45, activities: [] },
    ]);
    expect(parseWeeklyDays({ days: [{ dow: 3, canTrain: "yes", durationMin: 45 }] })).toEqual([
      { dow: 3, canTrain: false, durationMin: 45, activities: [] },
    ]);
  });

  it("ignores a duplicated day rather than counting it twice", () => {
    const got = parseWeeklyDays({
      days: [
        { dow: 1, canTrain: true, durationMin: 30, activities: [] },
        { dow: 1, canTrain: true, durationMin: 90, activities: [] },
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
        { dow: 2, canTrain: true, durationMin: 40, activities: [] },
        { dow: 4, canTrain: true, durationMin: 40, activities: [] },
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
    expect(got).toEqual({ days: [], activities: [], overridden: true });
  });

  it("sorts by weekday whatever order they arrive in", () => {
    const got = resolveAvailability({
      standing: [],
      weekly: [
        { dow: 6, canTrain: true, durationMin: 60, activities: [] },
        { dow: 2, canTrain: true, durationMin: 60, activities: [] },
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

describe("activities on a day", () => {
  it("parses the kinds it knows and drops the rest", () => {
    const got = parseWeeklyDays({
      days: [
        {
          dow: 2,
          canTrain: false,
          durationMin: null,
          activities: [
            { kind: "pt", name: "  Physio  ", minutes: 45 },
            { kind: "sport", minutes: 90 },
            { kind: "astrology", name: "nope" },
            { kind: "cardio", minutes: 2 },
            "not an object",
          ],
        },
      ],
    });
    expect(got![0].activities).toEqual([
      { kind: "pt", name: "Physio", minutes: 45 },
      // No name given, so the kind stands in rather than an empty string.
      { kind: "sport", name: "sport", minutes: 90 },
      // Two minutes is not a session; the figure is dropped, the activity is not.
      { kind: "cardio", name: "cardio", minutes: null },
    ]);
  });

  // The reason the field exists. PT on Tuesday with no gym session has to survive into the
  // context: it is leg work, and the stored rule about leg press the day after PT needs it.
  it("keeps activities on days the user cannot train", () => {
    const got = resolveAvailability({
      standing: [],
      weekly: [
        { dow: 1, canTrain: true, durationMin: 45, activities: [] },
        {
          dow: 2,
          canTrain: false,
          durationMin: null,
          activities: [{ kind: "pt", name: "PT", minutes: 45 }],
        },
      ],
    });
    expect(got.days.map((d) => d.dow)).toEqual([1]);
    expect(got.activities).toEqual([{ dow: 2, kind: "pt", name: "PT", minutes: 45 }]);
  });

  it("orders activities by weekday", () => {
    const got = resolveAvailability({
      standing: [],
      weekly: [
        { dow: 6, canTrain: false, durationMin: null, activities: [{ kind: "sport", name: "Volleyball", minutes: 90 }] },
        { dow: 2, canTrain: false, durationMin: null, activities: [{ kind: "pt", name: "PT", minutes: 45 }] },
      ],
    });
    expect(got.activities.map((a) => a.dow)).toEqual([2, 6]);
  });

  it("reports none when the standing preference is in use", () => {
    const got = resolveAvailability({
      standing: [{ dow: 1, canTrain: true, durationMin: 30 }],
      weekly: null,
    });
    expect(got.activities).toEqual([]);
    expect(got.overridden).toBe(false);
  });
});
