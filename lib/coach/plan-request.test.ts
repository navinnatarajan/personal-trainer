import { describe, expect, it } from "vitest";

import { decidePlanRequest } from "./plan-request";

const TZ = "America/New_York";

/**
 * The live state on the day the check-in failed: week 14 covering 3–6 Dec, 15 sets logged,
 * Sunday 6 Dec, check-in due. Used verbatim so these tests describe a real failure rather
 * than an invented one.
 */
const LIVE = {
  pending: null,
  active: { weekNumber: 14, startsOn: "2026-12-03", endsOn: "2026-12-06" },
  loggedSets: 15,
  highestWeekNumber: 14,
  timezone: TZ,
  now: new Date("2026-12-06T18:00:00Z"),
};

describe("the check-in that was broken", () => {
  const d = decidePlanRequest({ ...LIVE, intent: "checkin" });

  it("proceeds, where it used to refuse over logged sets", () => {
    expect(d.kind).toBe("proceed");
  });

  it("plans the next full week, not the one day that was left", () => {
    if (d.kind !== "proceed") throw new Error("expected proceed");
    expect(d.window.start).toBe("2026-12-07");
    expect(d.window.end).toBe("2026-12-13");
    expect(d.window.days).toBe(7);
    expect(d.window.partial).toBe(false);
  });

  it("takes the next week number", () => {
    if (d.kind !== "proceed") throw new Error("expected proceed");
    expect(d.weekNumber).toBe(15);
  });

  it("closes the outgoing week instead of discarding it", () => {
    if (d.kind !== "proceed") throw new Error("expected proceed");
    // Discarding would delete the prescriptions those 15 sets were performed against,
    // orphaning them and rewriting the week as never planned.
    expect(d.outgoing).toBe("close");
  });
});

describe("rebuild keeps the protection it was written for", () => {
  it("refuses once there is logged work, and says what to do instead", () => {
    const d = decidePlanRequest({ ...LIVE, intent: "rebuild" });
    expect(d.kind).toBe("refuse");
    if (d.kind !== "refuse") throw new Error("expected refuse");
    expect(d.reason).toContain("15 logged sets");
    expect(d.reason).toContain("Check in for next week");
  });

  it("allows a rebuild of an untrained week, and discards it", () => {
    const d = decidePlanRequest({ ...LIVE, intent: "rebuild", loggedSets: 0 });
    if (d.kind !== "proceed") throw new Error("expected proceed");
    expect(d.outgoing).toBe("discard");
    expect(d.weekNumber).toBe(14); // the same week, re-planned
    expect(d.window.start).toBe("2026-12-06"); // today to the week's end
    expect(d.window.end).toBe("2026-12-06");
  });

  it("singularises one set, because the message is read by a person", () => {
    const d = decidePlanRequest({ ...LIVE, intent: "rebuild", loggedSets: 1 });
    if (d.kind !== "refuse") throw new Error("expected refuse");
    expect(d.reason).toContain("1 logged set.");
  });
});

describe("a check-in with no active plan", () => {
  it("plans next week and has nothing to close", () => {
    const d = decidePlanRequest({ ...LIVE, intent: "checkin", active: null, loggedSets: 0 });
    if (d.kind !== "proceed") throw new Error("expected proceed");
    expect(d.outgoing).toBe("none");
    expect(d.weekNumber).toBe(15);
    expect(d.window.start).toBe("2026-12-07");
  });
});

describe("checking in before the week is over", () => {
  // Thursday, with the week running to Sunday. This is the case he asked about: the
  // check-in must not be blocked, and must not steal the days that are left either — it
  // plans the next week and the current one keeps its remaining days until it closes.
  const thursday = new Date("2026-12-10T18:00:00Z");
  const d = decidePlanRequest({
    intent: "checkin",
    active: { weekNumber: 15, startsOn: "2026-12-07", endsOn: "2026-12-13" },
    loggedSets: 6,
    pending: null,
    highestWeekNumber: 15,
    timezone: TZ,
    now: thursday,
  });

  it("is allowed mid-week", () => {
    expect(d.kind).toBe("proceed");
  });

  it("plans the week after, never the remainder of this one", () => {
    if (d.kind !== "proceed") throw new Error("expected proceed");
    expect(d.window.start).toBe("2026-12-14");
    expect(d.window.end).toBe("2026-12-20");
    expect(d.weekNumber).toBe(16);
  });
});

describe("week numbering", () => {
  it("follows the highest on record, not the active plan's number", () => {
    // A draft was discarded and regenerated, so the highest number is ahead of the active
    // week. Numbering from the active plan would reuse a number already taken.
    const d = decidePlanRequest({
      ...LIVE,
      intent: "checkin",
      highestWeekNumber: 17,
    });
    if (d.kind !== "proceed") throw new Error("expected proceed");
    expect(d.weekNumber).toBe(18);
  });
});

describe("a plan already waiting", () => {
  // This happened: a generation died silently, the button was pressed again, and week 16
  // was created for the same 7-13 Dec span as the week 15 draft — which the screen then
  // hid, because it shows the most recent row.
  it("refuses rather than creating a second week for the same span", () => {
    const d = decidePlanRequest({
      ...LIVE,
      intent: "checkin",
      active: null,
      loggedSets: 0,
      highestWeekNumber: 15,
      pending: { weekNumber: 15, status: "draft" },
    });
    expect(d.kind).toBe("refuse");
    if (d.kind !== "refuse") throw new Error("expected refuse");
    expect(d.reason).toContain("Week 15");
    expect(d.reason).toContain("review");
  });

  it("says to wait when one is still generating", () => {
    const d = decidePlanRequest({
      ...LIVE,
      intent: "checkin",
      pending: { weekNumber: 16, status: "generating" },
    });
    if (d.kind !== "refuse") throw new Error("expected refuse");
    expect(d.reason).toContain("still being built");
  });

  // The refusal must not depend on the intent: a rebuild alongside a pending draft would
  // produce the same two-plans-one-span mess.
  it("refuses a rebuild too", () => {
    const d = decidePlanRequest({
      ...LIVE,
      intent: "rebuild",
      loggedSets: 0,
      pending: { weekNumber: 15, status: "draft" },
    });
    expect(d.kind).toBe("refuse");
  });
});
