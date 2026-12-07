import { describe, expect, it } from "vitest";

import { checkinState, spanLabel } from "./checkin";

/** Week 14 as it actually ran: Thursday to Sunday, replanned mid-week. */
const WEEK14 = { startsOn: "2026-12-03", endsOn: "2026-12-06" };

describe("the state on the morning the bug was reported", () => {
  // Monday 7 Dec. Week 14 ended yesterday, so there is no plan for the week he is in.
  const s = checkinState({ today: "2026-12-07", checkinDow: 7, plan: WEEK14 });

  it("is due, and says the plan has run out", () => {
    expect(s.due).toBe(true);
    expect(s.planExhausted).toBe(true);
  });

  it("reports being one day overdue rather than six days away", () => {
    // The bug it guards: asking "is today Sunday?" in the abstract answers "no, Sunday is
    // in six days" while the user has nothing scheduled for today at all.
    expect(s.dueOn).toBe("2026-12-06");
    expect(s.daysAway).toBe(-1);
  });
});

describe("during the week", () => {
  const plan = { startsOn: "2026-12-07", endsOn: "2026-12-13" };

  it("is not due on the Monday, and counts down", () => {
    const s = checkinState({ today: "2026-12-07", checkinDow: 7, plan });
    expect(s.due).toBe(false);
    expect(s.daysAway).toBe(6);
    expect(s.planExhausted).toBe(false);
  });

  it("becomes due on the day itself", () => {
    const s = checkinState({ today: "2026-12-13", checkinDow: 7, plan });
    expect(s.due).toBe(true);
    expect(s.daysAway).toBe(0);
    // The plan still covers today, so it is due but not exhausted — he can still train.
    expect(s.planExhausted).toBe(false);
  });

  it("honours a check-in day other than Sunday", () => {
    const s = checkinState({ today: "2026-12-12", checkinDow: 6, plan });
    expect(s.dueOn).toBe("2026-12-12");
    expect(s.due).toBe(true);
  });
});

describe("edges", () => {
  it("treats no plan at all as due today", () => {
    const s = checkinState({ today: "2026-12-07", checkinDow: 7, plan: null });
    expect(s).toEqual({
      dueOn: "2026-12-07",
      daysAway: 0,
      due: true,
      planExhausted: true,
    });
  });

  // A replanned span can be too short to contain its own check-in weekday.
  it("falls back to the plan's last day when the span misses the check-in weekday", () => {
    const s = checkinState({
      today: "2026-12-05",
      checkinDow: 2, // Tuesday, which is not inside Thu-Sun
      plan: WEEK14,
    });
    expect(s.dueOn).toBe("2026-12-06");
    expect(s.due).toBe(false);
  });

  it("stays due once overdue by a long way", () => {
    const s = checkinState({ today: "2027-01-15", checkinDow: 7, plan: WEEK14 });
    expect(s.due).toBe(true);
    expect(s.planExhausted).toBe(true);
    expect(s.daysAway).toBeLessThan(-30);
  });
});

describe("spanLabel", () => {
  it("names both ends, with one month when they share it", () => {
    expect(spanLabel("2026-12-07", "2026-12-13")).toBe("Mon 7 – Sun 13 Dec");
  });

  it("names both months when the week straddles them", () => {
    expect(spanLabel("2026-11-30", "2026-12-06")).toBe("Mon 30 Nov – Sun 6 Dec");
  });
});
