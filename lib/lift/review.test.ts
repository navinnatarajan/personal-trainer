import { describe, expect, it } from "vitest";
import { chartBounds, deriveConsistency, performedSessionGroups, plotPoints } from "./review";

describe("deriveConsistency", () => {
  const sessions = [
    { date: "2026-11-16", attendanceOnly: false },
    { date: "2026-11-18", attendanceOnly: false },
    { date: "2026-11-27", attendanceOnly: true },
    { date: "2026-12-03", attendanceOnly: false },
    { date: "2026-12-04", attendanceOnly: false },
  ];

  const c = deriveConsistency({
    sessions,
    plannedByWeek: { "2026-11-30": 4 },
    today: "2026-12-05",
  });

  it("covers every week from the first session to today, including empty ones", () => {
    // A missing week and a zero week are identical in a chart that only plots what exists,
    // and the zero weeks are the shape worth seeing.
    expect(c.weeks.map((w) => w.monday)).toEqual([
      "2026-11-16",
      "2026-11-23",
      "2026-11-30",
    ]);
  });

  it("separates logged sessions from attendance-only ones", () => {
    expect(c.weeks[0]).toMatchObject({ logged: 2, attendance: 0 });
    expect(c.weeks[1]).toMatchObject({ logged: 0, attendance: 1 });
    expect(c.weeks[2]).toMatchObject({ logged: 2, attendance: 0 });
  });

  it("gives a denominator only where a plan exists", () => {
    expect(c.weeks[0].planned).toBeNull();
    expect(c.weeks[2].planned).toBe(4);
  });

  it("rates consistency against his own history", () => {
    expect(c.totalSessions).toBe(5);
    expect(c.weeksElapsed).toBe(3);
    expect(c.lifetimeRate).toBeCloseTo(1.67, 2);
    expect(c.thisWeek).toBe(2);
    expect(c.vsLifetime).toBeCloseTo(0.33, 2);
  });

  it("records which weekdays were trained, deduplicated", () => {
    expect(c.weeks[0].dows).toEqual([1, 3]);
    expect(c.weeks[2].dows).toEqual([4, 5]);
  });

  it("survives an empty history rather than dividing by zero", () => {
    const empty = deriveConsistency({ sessions: [], plannedByWeek: {}, today: "2026-12-05" });
    expect(empty).toMatchObject({ weeks: [], lifetimeRate: 0, weeksElapsed: 1 });
  });

  it("counts two sessions on one day as two sessions but one weekday", () => {
    const twice = deriveConsistency({
      sessions: [
        { date: "2026-12-03", attendanceOnly: false },
        { date: "2026-12-03", attendanceOnly: false },
      ],
      plannedByWeek: {},
      today: "2026-12-05",
    });
    expect(twice.weeks[0].logged).toBe(2);
    expect(twice.weeks[0].dows).toEqual([4]);
  });
});

describe("chartBounds", () => {
  it("forces a minimum span so flat data looks flat", () => {
    // His weight: 189.5 to 190.0 over fifteen weeks. Auto-scaling draws a mountain.
    const b = chartBounds([189.5, 190, 190, 190, 190], 6)!;
    expect(b.hi - b.lo).toBeCloseTo(6, 5);
    expect(b.lo).toBeLessThan(189.5);
    expect(b.hi).toBeGreaterThan(190);
  });

  it("leaves a range wider than the minimum alone", () => {
    expect(chartBounds([100, 120], 6)).toEqual({ lo: 100, hi: 120 });
  });

  it("is null for nothing", () => {
    expect(chartBounds([], 6)).toBeNull();
  });
});

describe("plotPoints", () => {
  it("spans the full width and inverts y for SVG", () => {
    const pts = plotPoints([0, 10], { lo: 0, hi: 10 }, 100, 50);
    // First point at the bottom-left, last at the top-right.
    expect(pts).toBe("0.0,50.0 100.0,0.0");
  });

  it("centres a single point rather than pinning it to the left edge", () => {
    expect(plotPoints([5], { lo: 0, hi: 10 }, 100, 50)).toBe("50.0,25.0");
  });

  it("does not divide by a zero span", () => {
    expect(plotPoints([5, 5], { lo: 5, hi: 5 }, 100, 50)).toBe("0.0,50.0 100.0,50.0");
  });
});

describe("performedSessionGroups", () => {
  const groupById = new Map([
    ["bench", "Chest"],
    ["incline", "Chest"],
    ["pulldown", "Back"],
    ["press", "Shoulders"],
  ]);
  const sets = [1, 2, 3];

  it("groups a day's exercises into one session carrying every group trained", () => {
    const out = performedSessionGroups({
      history: [
        { date: "2026-12-01", exerciseId: "bench", sets },
        { date: "2026-12-01", exerciseId: "incline", sets },
        { date: "2026-12-01", exerciseId: "press", sets },
      ],
      groupById,
      since: "2026-11-01",
    });
    expect(out).toHaveLength(1);
    expect(out[0].groups).toEqual(["Chest", "Shoulders"]);
    expect(out[0].dow).toBe(2); // 1 Dec 2026 is a Tuesday
  });

  // This is the case the type checker caught: history dates are Date objects, and
  // String(date).slice(0, 10) yields "Tue Dec 01" — which sorts and compares as garbage.
  it("accepts Date objects, which is what the history layer actually supplies", () => {
    const out = performedSessionGroups({
      history: [{ date: new Date("2026-12-01T00:00:00Z"), exerciseId: "bench", sets }],
      groupById,
      since: "2026-11-01",
    });
    expect(out).toEqual([
      { date: "2026-12-01", dow: 2, groups: ["Chest"], isRest: false },
    ]);
  });

  it("drops sessions before the window and exercises with no sets", () => {
    const out = performedSessionGroups({
      history: [
        { date: "2026-09-01", exerciseId: "bench", sets },
        { date: "2026-12-01", exerciseId: "pulldown", sets: [] },
        { date: "2026-12-02", exerciseId: "pulldown", sets },
      ],
      groupById,
      since: "2026-11-01",
    });
    expect(out.map((s) => s.date)).toEqual(["2026-12-02"]);
  });

  it("ignores an exercise missing from the library rather than inventing a group", () => {
    const out = performedSessionGroups({
      history: [{ date: "2026-12-01", exerciseId: "unknown-id", sets }],
      groupById,
      since: "2026-11-01",
    });
    expect(out).toEqual([]);
  });

  it("returns Sunday as 7, so consecutive-day checks survive the week boundary", () => {
    const out = performedSessionGroups({
      history: [{ date: "2026-12-06", exerciseId: "bench", sets }],
      groupById,
      since: "2026-11-01",
    });
    expect(out[0].dow).toBe(7); // 6 Dec 2026 is a Sunday
  });
});
