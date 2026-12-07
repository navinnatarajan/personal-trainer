/**
 * What a plan request should do, decided separately from doing it.
 *
 * This exists because the bug it fixes was untestable where it lived. `requestPlan` read
 * the active plan, counted logged sets, chose a window and a week number, and started
 * generation — all inside one Server Action reachable only through a browser session. The
 * decision was never wrong in a way a unit test could see, and it was wrong in two ways at
 * once on live data.
 *
 * The failure, 6 December, verified against the live project: an active plan covering
 * 3–6 Dec with 15 logged sets, and the check-in due that day.
 *
 *   1. The logged-sets guard refused the request outright. Correct for a rebuild — there
 *      was real work to protect — and wrong for a check-in, because logged work is the
 *      normal state of a week that is ending.
 *   2. Behind that, the window was `{ start: 12-06, end: 12-06 }`. Even with the guard
 *      passed, a Sunday check-in would have produced a one-day week instead of 7–13 Dec.
 *
 * Both come from the same root: one code path served two intents that want opposite
 * things from the same inputs.
 */
import { planWindow, type PlanWindow } from "./run-generation";

export type PlanIntent = "checkin" | "rebuild";

export interface PlanRequestInput {
  intent: PlanIntent;
  /** The currently active week plan, if there is one. */
  active: { weekNumber: number; startsOn: string; endsOn: string } | null;
  /** Sets logged against the active plan. Only consulted for a rebuild. */
  loggedSets: number;
  /**
   * A plan already waiting to be reviewed or still generating, if there is one.
   *
   * Checked because it happened: a generation died silently, the user pressed the button
   * again, and a second week was created for the identical span — week 15 as a draft and
   * week 16 generating, both covering 7–13 Dec. The screen then showed the newer, emptier
   * one and the finished plan was invisible. The UI guards this by rendering a review
   * screen instead of a check-in, but a guard that only exists in the UI is not a guard.
   */
  pending: { weekNumber: number; status: "draft" | "generating" } | null;
  /** The highest week number on record, so the next one can follow it. */
  highestWeekNumber: number;
  timezone: string;
  now?: Date;
}

export type PlanRequestDecision =
  | { kind: "refuse"; reason: string }
  | {
      kind: "proceed";
      /** What to do with the outgoing active plan before generating. */
      outgoing: "close" | "discard" | "none";
      weekNumber: number;
      window: PlanWindow;
    };

export function decidePlanRequest(input: PlanRequestInput): PlanRequestDecision {
  const { intent, active, loggedSets, highestWeekNumber, timezone, pending } = input;
  const now = input.now ?? new Date();

  // Before anything else: never create a second plan alongside one that is already waiting.
  if (pending) {
    return {
      kind: "refuse",
      reason:
        pending.status === "draft"
          ? `Week ${pending.weekNumber} is already built and waiting for you to review it. Approve it or discard it first.`
          : `Week ${pending.weekNumber} is still being built. Give it a minute, or reload if it has been longer than that.`,
    };
  }

  // A rebuild replaces the plan for the week you are in, so logged work is exactly what it
  // must not throw away. Refusing is right here, and the message points at the way out.
  if (intent === "rebuild" && active && loggedSets > 0) {
    return {
      kind: "refuse",
      reason:
        `Week ${active.weekNumber} already has ${loggedSets} logged set${
          loggedSets === 1 ? "" : "s"
        }. Rebuilding would throw that away. Check in for next week instead.`,
    };
  }

  const window = planWindow(
    timezone,
    active ? { startsOn: active.startsOn, endsOn: active.endsOn } : null,
    now,
    intent,
  );

  // A rebuilt week keeps its number — it is the same week, re-planned. A check-in is the
  // next week and takes the next number, whether or not a week was active.
  const weekNumber =
    intent === "rebuild" && active ? active.weekNumber : highestWeekNumber + 1;

  return {
    kind: "proceed",
    outgoing: !active
      ? "none"
      : intent === "checkin"
        ? // Completed, not discarded. The week happened, and its prescriptions are what
          // every adherence figure is measured against — deleting them would orphan the
          // logged sets and rewrite the week as "never planned".
          "close"
        : "discard",
    weekNumber,
    window,
  };
}
