/**
 * When the check-in is due, decided once for both screens that ask.
 *
 * Lift computed this inline and Plan did not compute it at all, which is how the bug
 * happened: Lift correctly said "check-in is 1 day overdue" and linked to a Plan screen
 * that offered no way to check in. One rule, one place, used by both.
 *
 * The rule is the check-in day *of the active plan's week*, not a weekday in the abstract.
 * On Monday 7 Dec with a plan that ran 3–6 Dec, a bare "is today Sunday?" says no and the
 * user is left with no plan for the week they are standing in.
 */
import { isoDow } from "./week";

export interface CheckinState {
  /** The date the check-in becomes available. */
  dueOn: string;
  /** Negative once it is overdue; 0 on the day. */
  daysAway: number;
  due: boolean;
  /** True when the active plan has already run out, which is stronger than merely due. */
  planExhausted: boolean;
}

/**
 * @param plan the active plan's span, or null when there is none
 * @param checkinDow ISO weekday, 1 Monday through 7 Sunday
 */
export function checkinState(input: {
  today: string;
  checkinDow: number;
  plan: { startsOn: string; endsOn: string } | null;
}): CheckinState {
  const { today, checkinDow, plan } = input;

  // No plan at all: there is nothing to finish, so checking in is the only thing to do.
  if (!plan) {
    return { dueOn: today, daysAway: 0, due: true, planExhausted: true };
  }

  const dueOn = checkinDateFor(plan, checkinDow);
  const daysAway = dayDiff(dueOn, today);

  return {
    dueOn,
    daysAway,
    due: daysAway <= 0,
    // Past the end of the plan: every prescribed day has been and gone, so the user has
    // nothing scheduled for the week they are actually in.
    planExhausted: today > plan.endsOn,
  };
}

/**
 * The date within a plan's span that is its check-in day.
 *
 * Falls back to the plan's last day when the span is too short to contain that weekday —
 * a four-day replanned week with a Wednesday check-in day still has to end somewhere, and
 * the last day is the only answer that cannot be in the past before the plan is over.
 */
function checkinDateFor(
  plan: { startsOn: string; endsOn: string },
  checkinDow: number,
): string {
  for (let d = plan.startsOn; d <= plan.endsOn; d = addDays(d, 1)) {
    if (isoDow(d) === checkinDow) return d;
  }
  return plan.endsOn;
}

function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function dayDiff(from: string, to: string): number {
  return Math.round(
    (Date.parse(`${from}T00:00:00Z`) - Date.parse(`${to}T00:00:00Z`)) / 86_400_000,
  );
}

/** "Mon 7 – Sun 13 Dec", for telling the user what a check-in is about to build. */
export function spanLabel(start: string, end: string): string {
  const fmt = (iso: string, withMonth: boolean) => {
    const d = new Date(`${iso}T00:00:00Z`);
    const dow = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getUTCDay()];
    const month = [
      "Jan", "Feb", "Mar", "Apr", "May", "Jun",
      "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
    ][d.getUTCMonth()];
    return `${dow} ${d.getUTCDate()}${withMonth ? ` ${month}` : ""}`;
  };
  const sameMonth = start.slice(0, 7) === end.slice(0, 7);
  return `${fmt(start, !sameMonth)} – ${fmt(end, true)}`;
}
