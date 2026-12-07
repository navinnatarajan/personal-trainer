import { describe, expect, it } from "vitest";
import {
  addDays,
  buildWeek,
  defaultSelection,
  groupLabel,
  groupWeek,
  isoDow,
  mondayOf,
  subtitle,
  theme,
  type ActualDay,
  type PlannedDay,
} from "./week";

const planned = (
  date: string,
  name: string,
  groups: Record<string, number> = { Chest: 1 },
  isRest = false,
): PlannedDay & { date: string } => ({
  date,
  id: `p-${date}`,
  name,
  headline: "",
  skippedAt: null,
  skipReason: null,
  budget: 30,
  warmupMin: 5,
  isRest,
  exercises: [],
  groups,
});

const actual = (
  date: string,
  sets: number,
  opts: Partial<ActualDay> = {},
): ActualDay & { date: string } => ({
  date,
  name: "Session",
  status: "completed",
  sets,
  minutes: 30,
  attendanceOnly: false,
  unplanned: false,
  representative: true,
  ...opts,
});

describe("isoDow and mondayOf", () => {
  it("treats Sunday as 7, not 0", () => {
    expect(isoDow("2026-12-06")).toBe(7);
    expect(isoDow("2026-11-30")).toBe(1);
  });

  it("finds the Monday of a mid-week date", () => {
    // The plan starts on a Thursday, which is what broke the earlier version.
    expect(mondayOf("2026-12-03")).toBe("2026-11-30");
    expect(mondayOf("2026-11-30")).toBe("2026-11-30");
    expect(mondayOf("2026-12-06")).toBe("2026-11-30");
  });

  it("crosses a month boundary", () => {
    expect(addDays("2026-11-30", 2)).toBe("2026-12-02");
    expect(addDays("2026-12-01", -1)).toBe("2026-11-30");
  });
});

describe("buildWeek on his real week", () => {
  const week = buildWeek({
    anchorDate: "2026-12-03",
    today: "2026-12-05",
    checkinDow: 7,
    planned: [
      planned("2026-12-03", "Full Body — return from illness", { Chest: 1, Back: 1, Legs: 1 }),
      planned("2026-12-04", "Upper", { Chest: 1, Back: 1, Triceps: 1 }),
      planned("2026-12-05", "Rest", { Core: 1 }, true),
      planned("2026-12-06", "Lower + Back Width", { Legs: 3, Back: 1 }),
    ],
    actual: [
      actual("2026-12-02", 0, { attendanceOnly: true, unplanned: true, name: "Gym - session 1 back" }),
      actual("2026-12-03", 6),
      actual("2026-12-04", 9, { minutes: 42 }),
    ],
  });

  it("is always seven days from the Monday", () => {
    expect(week).toHaveLength(7);
    expect(week[0].date).toBe("2026-11-30");
    expect(week[6].date).toBe("2026-12-06");
  });

  // The bug the mockup caught: labels from a fixed array rather than the dates.
  it("labels every weekday from its own date", () => {
    expect(week.map((c) => c.dowLabel)).toEqual(["Mon","Tue","Wed","Thu","Fri","Sat","Sun"]);
  });

  it("marks today and the check-in day independently", () => {
    expect(week.filter((c) => c.isToday).map((c) => c.date)).toEqual(["2026-12-05"]);
    expect(week.filter((c) => c.isCheckin).map((c) => c.dowLabel)).toEqual(["Sun"]);
  });

  // Keying on planned_session_id is what made this day invisible.
  it("includes a session the plan never prescribed", () => {
    const wed = week.find((c) => c.date === "2026-12-02")!;
    expect(wed.planned).toBeNull();
    expect(wed.actual?.unplanned).toBe(true);
    expect(wed.state).toBe("logged_no_sets");
  });

  it("classifies every day", () => {
    const states = Object.fromEntries(week.map((c) => [c.dowLabel, c.state]));
    expect(states).toEqual({
      Mon: "free",
      Tue: "free",
      Wed: "logged_no_sets",
      Thu: "done",
      Fri: "done",
      Sat: "rest",
      Sun: "planned",
    });
  });

  it("calls a past prescription with nothing logged missed, not planned", () => {
    const w = buildWeek({
      anchorDate: "2026-12-03",
      today: "2026-12-05",
      checkinDow: 7,
      planned: [planned("2026-12-03", "Upper")],
      actual: [],
    });
    expect(w.find((c) => c.date === "2026-12-03")!.state).toBe("missed");
  });

  it("does not call a rest day missed", () => {
    const w = buildWeek({
      anchorDate: "2026-12-03",
      today: "2026-12-06",
      checkinDow: 7,
      planned: [planned("2026-12-05", "Rest", { Core: 1 }, true)],
      actual: [],
    });
    expect(w.find((c) => c.date === "2026-12-05")!.state).toBe("rest");
  });

  describe("groupWeek", () => {
    const groups = groupWeek(week, "2026-12-05");

    it("hides empty groups", () => {
      expect(groups.map((g) => g.label)).toEqual(["Up next", "Done this week", "Free days"]);
    });

    it("puts today in a list rather than lifting it out", () => {
      const next = groups.find((g) => g.label === "Up next")!;
      expect(next.rows.map((r) => r.dowLabel)).toEqual(["Sat", "Sun"]);
    });

    it("counts the unplanned session as done", () => {
      const done = groups.find((g) => g.label === "Done this week")!;
      expect(done.rows.map((r) => r.dowLabel)).toEqual(["Wed", "Thu", "Fri"]);
    });
  });

  describe("defaultSelection", () => {
    it("opens on today when today has something on it", () => {
      expect(defaultSelection(week, "2026-12-05")).toBe("2026-12-05");
    });

    it("skips a free today for the next real training day", () => {
      const w = buildWeek({
        anchorDate: "2026-12-03", today: "2026-12-01", checkinDow: 7,
        planned: [
          planned("2026-12-05", "Rest", { Core: 1 }, true),
          planned("2026-12-06", "Lower"),
        ],
        actual: [],
      });
      // Saturday is the next day with a prescription, but it is a rest day and tells the
      // reader nothing to act on.
      expect(defaultSelection(w, "2026-12-01")).toBe("2026-12-06");
    });

    it("always returns a date in the week", () => {
      const empty = buildWeek({
        anchorDate: "2026-12-03", today: "2026-12-01", checkinDow: 7,
        planned: [], actual: [],
      });
      expect(empty.map((c) => c.date)).toContain(defaultSelection(empty, "2026-12-01"));
    });
  });
});

describe("theme and subtitle", () => {
  it("splits the model's em-dash names into a hierarchy", () => {
    expect(theme("Full Body — return from illness")).toBe("Full Body");
    expect(subtitle("Full Body — return from illness")).toBe("return from illness");
  });

  it("leaves a plain name alone", () => {
    expect(theme("Upper")).toBe("Upper");
    expect(subtitle("Upper")).toBe("");
  });

  it("handles a hyphen and an en dash as well as an em dash", () => {
    expect(theme("Lower - heavy")).toBe("Lower");
    expect(theme("Lower – heavy")).toBe("Lower");
  });

  // "Lower + Back Width" must not be split: the separator is a dash, not a plus.
  it("does not split on a plus", () => {
    expect(theme("Lower + Back Width")).toBe("Lower + Back Width");
    expect(subtitle("Lower + Back Width")).toBe("");
  });
});

describe("groupLabel", () => {
  it("lists groups busiest first", () => {
    expect(groupLabel({ Back: 1, Legs: 3, Shoulders: 2 })).toBe("Legs · Shoulders · Back");
  });

  it("is empty for nothing", () => {
    expect(groupLabel({})).toBe("");
  });
});

describe("a day skipped on purpose", () => {
  const skip = (d: PlannedDay & { date: string }) => ({
    ...d,
    skippedAt: "2026-12-06T18:00:00Z",
    skipReason: "travelling",
  });

  it("reads as skipped, not as missed, once the day has passed", () => {
    const week = buildWeek({
      anchorDate: "2026-12-07",
      checkinDow: 7,
      today: "2026-12-10",
      planned: [skip(planned("2026-12-08", "Lower"))],
      actual: [],
    });
    expect(week.find((c) => c.date === "2026-12-08")!.state).toBe("skipped");
  });

  // Checked before the past/future split: a day skipped in advance is still skipped, and
  // reading it as "planned" would keep offering a session already declined.
  it("reads as skipped before the day arrives too", () => {
    const week = buildWeek({
      anchorDate: "2026-12-07",
      checkinDow: 7,
      today: "2026-12-07",
      planned: [skip(planned("2026-12-09", "Lower"))],
      actual: [],
    });
    expect(week.find((c) => c.date === "2026-12-09")!.state).toBe("skipped");
  });

  // A skip cannot win over work that actually happened. The database refuses to skip a day
  // with logged sets, but if both ever coexist the performed session is the truth.
  it("loses to a session that was actually logged", () => {
    const week = buildWeek({
      anchorDate: "2026-12-07",
      checkinDow: 7,
      today: "2026-12-10",
      planned: [skip(planned("2026-12-08", "Lower"))],
      actual: [
        {
          date: "2026-12-08",
          name: "Lower",
          status: "completed",
          sets: 9,
          minutes: 34,
          attendanceOnly: false,
          unplanned: false,
          representative: true,
        } as ActualDay & { date: string },
      ],
    });
    expect(week.find((c) => c.date === "2026-12-08")!.state).toBe("done");
  });

  it("leaves a rest day as rest even if something skipped it", () => {
    const week = buildWeek({
      anchorDate: "2026-12-07",
      checkinDow: 7,
      today: "2026-12-10",
      planned: [skip(planned("2026-12-08", "Rest", {}, true))],
      actual: [],
    });
    expect(week.find((c) => c.date === "2026-12-08")!.state).toBe("rest");
  });
});
