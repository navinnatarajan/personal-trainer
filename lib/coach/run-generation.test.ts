import { describe, expect, it } from "vitest";

import { addDays, nextWeekStart, planWindow, sanitiseError } from "./run-generation";

describe("sanitiseError", () => {
  it("redacts an Anthropic key", () => {
    const out = sanitiseError("401 invalid key sk-ant-api03-abc123DEF-xyz from upstream");
    expect(out).not.toContain("sk-ant-api03");
    expect(out).toContain("[redacted]");
  });

  it("redacts Supabase keys in both formats", () => {
    expect(sanitiseError("bad sb_secret_abc123 here")).toContain("[redacted]");
    expect(sanitiseError("bad sb_publishable_abc123 here")).toContain("[redacted]");
    expect(sanitiseError("jwt eyJhbGciOi.eyJzdWIi.sigpart failed")).toContain("[redacted]");
  });

  it("keeps the useful part of the message", () => {
    const out = sanitiseError("Rate limit exceeded, retry after 30s");
    expect(out).toBe("Rate limit exceeded, retry after 30s");
  });

  it("collapses whitespace and truncates, so a huge upstream body cannot fill the column", () => {
    const out = sanitiseError("a\n\n  b" + " x".repeat(600));
    expect(out).toContain("a b");
    expect(out.length).toBeLessThanOrEqual(500);
  });
});

describe("nextWeekStart", () => {
  // The week a plan covers must come from the user's local date. toISOString() is UTC and
  // returns tomorrow between local midnight and UTC midnight, which would plan the wrong
  // week entirely — the same class of bug that once dropped a session from the history.
  it("returns the coming Monday from a midweek day", () => {
    // Wed 18 Nov 2026, 10:00 New York
    expect(nextWeekStart("America/New_York", new Date("2026-11-18T15:00:00Z"))).toBe(
      "2026-11-23",
    );
  });

  it("returns today when today is Monday", () => {
    expect(nextWeekStart("America/New_York", new Date("2026-11-23T15:00:00Z"))).toBe(
      "2026-11-23",
    );
  });

  it("returns tomorrow when today is Sunday", () => {
    expect(nextWeekStart("America/New_York", new Date("2026-11-22T15:00:00Z"))).toBe(
      "2026-11-23",
    );
  });

  it("uses the local date late in the evening, not the UTC one", () => {
    // 23:30 Sunday 22 Nov in New York is already Monday 23 Nov in UTC.
    // Local Sunday means the coming Monday is the 23rd; using UTC would give the 30th.
    const lateSunday = new Date("2026-11-23T04:30:00Z");
    expect(nextWeekStart("America/New_York", lateSunday)).toBe("2026-11-23");
  });

  it("respects a timezone ahead of UTC", () => {
    // 20:00 UTC Sunday is already Monday in Kolkata, so that week has started.
    expect(nextWeekStart("Asia/Kolkata", new Date("2026-11-22T20:00:00Z"))).toBe(
      "2026-11-23",
    );
  });
});

describe("addDays", () => {
  it("adds across a month boundary", () => {
    expect(addDays("2026-11-30", 6)).toBe("2026-12-06");
  });

  it("adds across a year boundary", () => {
    expect(addDays("2026-12-28", 6)).toBe("2027-01-03");
  });

  it("is a no-op for zero", () => {
    expect(addDays("2026-11-23", 0)).toBe("2026-11-23");
  });
});

describe("planWindow", () => {
  const TZ = "America/New_York";

  it("plans the coming week when nothing is under way", () => {
    // Saturday 28 Nov -> Mon 30 Nov through Sun 6 Dec.
    const w = planWindow(TZ, null, new Date("2026-11-28T18:00:00Z"));
    expect(w).toEqual({ start: "2026-11-30", end: "2026-12-06", partial: false, days: 7 });
  });

  it("covers today to the week's end when replanning mid-week", () => {
    // The bug this exists for: rebuilding on Wednesday used to jump to the following
    // Monday, deleting the current plan and leaving Wed-Sun with nothing in it.
    const w = planWindow(
      TZ,
      { startsOn: "2026-11-30", endsOn: "2026-12-06" },
      new Date("2026-12-02T18:00:00Z"),
    );
    expect(w).toEqual({ start: "2026-12-02", end: "2026-12-06", partial: true, days: 5 });
  });

  it("is not partial when replanning on the week's first day", () => {
    const w = planWindow(
      TZ,
      { startsOn: "2026-11-30", endsOn: "2026-12-06" },
      new Date("2026-11-30T18:00:00Z"),
    );
    expect(w.partial).toBe(false);
    expect(w.days).toBe(7);
  });

  it("leaves a single day when replanning on the last day", () => {
    const w = planWindow(
      TZ,
      { startsOn: "2026-11-30", endsOn: "2026-12-06" },
      new Date("2026-12-06T18:00:00Z"),
    );
    expect(w).toEqual({ start: "2026-12-06", end: "2026-12-06", partial: true, days: 1 });
  });

  it("plans the next week when the existing one has already ended", () => {
    const w = planWindow(
      TZ,
      { startsOn: "2026-11-16", endsOn: "2026-11-22" },
      new Date("2026-11-28T18:00:00Z"),
    );
    expect(w.start).toBe("2026-11-30");
    expect(w.partial).toBe(false);
  });

  it("uses the local date, not UTC, late in the evening", () => {
    // 22:00 Wednesday in New York is already Thursday in UTC. Using UTC would drop a day
    // from the window and skip Wednesday entirely.
    const w = planWindow(
      TZ,
      { startsOn: "2026-11-30", endsOn: "2026-12-06" },
      new Date("2026-12-03T03:00:00Z"),
    );
    expect(w.start).toBe("2026-12-02");
    expect(w.days).toBe(5);
  });
});

describe("planWindow, checking in versus rebuilding", () => {
  // The exact live failure: Sunday 6 Dec, active plan 3-6 Dec, check-in due that day.
  const sunday = new Date("2026-12-06T18:00:00Z");
  const active = { startsOn: "2026-12-03", endsOn: "2026-12-06" };

  it("plans the next full week on a check-in, not the day that is left", () => {
    const w = planWindow("America/New_York", active, sunday, "checkin");
    expect(w).toEqual({
      start: "2026-12-07",
      end: "2026-12-13",
      partial: false,
      days: 7,
    });
  });

  it("still keeps the current week's end on a rebuild", () => {
    const w = planWindow("America/New_York", active, sunday, "rebuild");
    expect(w).toEqual({
      start: "2026-12-06",
      end: "2026-12-06",
      partial: true,
      days: 1,
    });
  });

  // The regression this guards: a check-in on the last day of a plan used to collapse to
  // a one-day week, because the only window logic was the mid-week rebuild path.
  it("never returns a partial week for a check-in, whatever the active plan says", () => {
    for (const ends of ["2026-12-06", "2026-12-09", "2026-12-20"]) {
      const w = planWindow(
        "America/New_York",
        { startsOn: "2026-12-03", endsOn: ends },
        sunday,
        "checkin",
      );
      expect(w.days, ends).toBe(7);
      expect(w.partial, ends).toBe(false);
      expect(w.start, ends).toBe("2026-12-07");
    }
  });

  it("defaults to rebuild, so existing callers are unchanged", () => {
    expect(planWindow("America/New_York", active, sunday)).toEqual(
      planWindow("America/New_York", active, sunday, "rebuild"),
    );
  });
});
