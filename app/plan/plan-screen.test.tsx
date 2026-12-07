/**
 * The Plan screen's states, each checked for a way forward.
 *
 * Written after the screen reached a dead end in real use. With a committed week, the
 * `CheckIn` form rendered only when there was no plan at all, so the tab showed a headline
 * and a link back to Lift and nothing else — while Lift was saying "check-in is 1 day
 * overdue" and linking here.
 *
 * The bug class is what these tests guard: a state the user can enter and cannot act in.
 * Every branch has to offer something, and the committed branch has to offer the check-in.
 */
import { renderToStaticMarkup } from "react-dom/server";
import React from "react";
import { describe, expect, it } from "vitest";

import { PlanScreen } from "./plan-screen";
import type { GenerationStatus } from "@/lib/coach/run-generation";

const STANDING = [1, 2, 3, 4, 5, 6, 7].map((dow) => ({
  dow,
  canTrain: true,
  durationMin: dow >= 6 ? 60 : 30,
}));

const PLAN = {
  headline: "Rebuild week",
  week_note: "Back to full volume.",
  sessions: [
    { dow: "Mon", date: "2026-12-07", session_name: "Lower", time_budget_min: 45, exercises: [] },
    { dow: "Thu", date: "2026-12-10", session_name: "Upper", time_budget_min: 45, exercises: [] },
  ],
  checklist: [],
};

const committed: GenerationStatus = {
  weekPlanId: "wp-1",
  weekNumber: 14,
  status: "active",
  plan: PLAN,
  // Always an array in production: the column is `text[] not null default '{}'` and
  // getGenerationStatus coalesces it. Spelled out so the fixture matches reality rather
  // than tempting a defensive `?? []` into the component for a case that cannot happen.
  warnings: [],
  source: "model",
  error: null,
  elapsedSec: 0,
} as unknown as GenerationStatus;

/** The live state when the dead end was hit: week 14 spent, check-in a day overdue. */
const OVERDUE = { due: true, daysAway: -1, planExhausted: true, nextSpan: "Mon 7 – Sun 13 Dec" };
const MIDWEEK = { due: false, daysAway: 4, planExhausted: false, nextSpan: "Mon 14 – Sun 20 Dec" };

const render = (
  status: GenerationStatus | null,
  checkin: typeof OVERDUE = OVERDUE,
  saved: { savedNotes?: string; savedDays?: typeof STANDING | null } = {},
) =>
  renderToStaticMarkup(
    React.createElement(PlanScreen, {
      initialStatus: status,
      checkinDow: 7,
      standingDays: STANDING,
      savedNotes: saved.savedNotes ?? "",
      savedDays: saved.savedDays ?? null,
      checkin,
      rebuild: null,
    }),
  );

describe("a committed week", () => {
  it("offers the check-in as the primary action once it is due", () => {
    const html = render(committed, OVERDUE);
    expect(html).toContain("Check in for next week");
    // The caption has to say what it will build, or the button is a leap of faith.
    expect(html).toContain("Mon 7 – Sun 13 Dec");
    expect(html).toContain("This week is over");
  });

  it("still offers it before it is due, but quietly", () => {
    const html = render(committed, MIDWEEK);
    expect(html).toContain("Check in early for next week");
    expect(html).toContain("Check-in is in 4 days");
    // Seeing the week is the primary action while the week is still live.
    expect(html).toContain("See the week on Lift");
  });

  it("keeps the link to Lift either way, since the sessions live there now", () => {
    for (const c of [OVERDUE, MIDWEEK]) {
      expect(render(committed, c)).toContain("See the week on Lift");
    }
  });

  // The regression itself: a committed week used to render no check-in control at all.
  it("never renders a committed week without a check-in control", () => {
    for (const c of [OVERDUE, MIDWEEK]) {
      expect(render(committed, c)).toMatch(/Check in/);
    }
  });
});

describe("no plan at all", () => {
  it("goes straight to the check-in form", () => {
    const html = render(null);
    expect(html).toContain("Build next week");
    expect(html).toContain("Days this week");
    expect(html).toContain("Build my week");
  });

  it("does not claim to be closing a week there is none of", () => {
    const html = render(null);
    expect(html).not.toContain("closes week");
    expect(html).not.toContain("Not yet");
  });
});

/**
 * The check-in that was destroyed.
 *
 * The form held notes in `useState("")` and days from the standing preference, so after
 * any page load a regenerate submitted an empty note and the default week — and the
 * action's upsert wrote them over the real check-in. The user lost "PT on Tuesday,
 * travelling Wednesday, hotel gym Friday" and got a plan that scheduled legs the day after
 * PT and a session on a travel day.
 */
describe("a check-in already on record", () => {
  const SAVED_NOTES = "PT on Tuesday. Travelling Wednesday, hotel gym Friday.";
  const SAVED_DAYS = [
    { dow: 1, canTrain: true, durationMin: 45 },
    { dow: 2, canTrain: false, durationMin: 45 },
    { dow: 3, canTrain: true, durationMin: 45 },
    { dow: 4, canTrain: false, durationMin: 30 },
    { dow: 5, canTrain: true, durationMin: 45 },
    { dow: 6, canTrain: false, durationMin: 60 },
    { dow: 7, canTrain: true, durationMin: 60 },
  ];

  it("opens the form with the user's own words, not a blank box", () => {
    const html = render(null, OVERDUE, { savedNotes: SAVED_NOTES });
    expect(html).toContain("PT on Tuesday");
  });

  it("opens the day editor on the stored override, not the standing week", () => {
    const html = render(null, OVERDUE, { savedDays: SAVED_DAYS });
    // Four training days at 45/45/45/60, not seven at 30/30/30/30/30/60/60.
    expect(html).toContain("4 days, 195 min total");
  });

  it("falls back to the standing week when nothing is stored", () => {
    const html = render(null, OVERDUE);
    expect(html).toContain("7 days, 270 min total");
  });
});

describe("every state offers an action", () => {
  // The guard that generalises. A screen the user can reach and cannot act in is the
  // failure that was shipped; this fails if any branch becomes inert.
  const states: Array<[string, GenerationStatus | null]> = [
    ["no plan", null],
    ["committed", committed],
    ["draft", { ...committed, status: "draft" } as GenerationStatus],
    ["failed", { ...committed, status: "failed", error: "timed out" } as unknown as GenerationStatus],
  ];

  for (const [name, status] of states) {
    it(`${name} renders at least one button or link`, () => {
      const html = render(status);
      const controls =
        (html.match(/<button/g) ?? []).length + (html.match(/<a /g) ?? []).length;
      expect(controls, name).toBeGreaterThan(0);
    });
  }

  // Generating is the one state that is deliberately inert — there is nothing to do but
  // wait — so it is asserted to say so rather than to offer a control.
  it("generating explains the wait instead of offering a control", () => {
    const html = render({ ...committed, status: "generating", elapsedSec: 12 } as unknown as GenerationStatus);
    expect(html).toMatch(/building|Building/);
  });
});

/**
 * Activities as structured input.
 *
 * They could previously only be typed into the notes box, which is how "PT on Tuesday"
 * came to be destroyed by a regenerate — and with it the only thing that let the coach
 * keep loaded leg work off the Wednesday.
 */
describe("other activities on a day", () => {
  const WITH_PT = [
    { dow: 1, canTrain: true, durationMin: 45, activities: [] },
    {
      dow: 2,
      canTrain: false,
      durationMin: 45,
      activities: [{ kind: "pt", name: "PT" }],
    },
    { dow: 3, canTrain: true, durationMin: 45, activities: [] },
    { dow: 4, canTrain: false, durationMin: 30, activities: [] },
    { dow: 5, canTrain: true, durationMin: 30, activities: [] },
    {
      dow: 6,
      canTrain: false,
      durationMin: 60,
      activities: [{ kind: "sport", name: "Volleyball" }],
    },
    { dow: 7, canTrain: true, durationMin: 60, activities: [] },
  ];

  it("shows what is on a day that is not a training day", () => {
    const html = render(null, OVERDUE, { savedDays: WITH_PT as never });
    expect(html).toContain("PT");
    expect(html).toContain("Volleyball");
  });

  it("counts them separately from training days", () => {
    const html = render(null, OVERDUE, { savedDays: WITH_PT as never });
    expect(html).toContain("4 days, 180 min total");
    expect(html).toContain("2 other activities");
  });

  it("offers the picker on every day, not only trainable ones", () => {
    const html = render(null, OVERDUE, { savedDays: WITH_PT as never });
    for (const d of ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]) {
      expect(html, d).toContain(`Other activity on ${d}`);
    }
  });
});
