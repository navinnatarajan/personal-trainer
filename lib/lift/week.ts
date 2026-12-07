/**
 * The Lift screen's week, assembled from the plan and from what was actually done.
 *
 * Pure, because every structural bug the mockup turned up was in this shape rather than in
 * the markup: weekday labels taken from a fixed array instead of the dates, a strip scoped
 * to the plan that could not show a session done outside it, and a day with no card behind
 * its own chip. All four are testable here without a browser.
 */

export type DayState =
  | "done"            // a session with logged sets
  | "logged_no_sets"  // it happened, the numbers did not survive
  | "planned"         // prescribed, not yet done
  | "skipped"         // prescribed, and deliberately not done
  | "missed"          // prescribed, in the past, never done
  | "rest"            // a deliberate rest day
  | "free";           // nothing prescribed and nothing logged

export interface PlannedExercise {
  name: string;
  group: string;
  sets: number;
  reps: string;
  weight: number | null;
  restSec: number;
  tag: string | null;
  note: string;
}

export interface PlannedDay {
  id: string;
  name: string;
  /**
   * Set when the user deliberately skipped this day.
   *
   * Distinct from `missed`, and the distinction is the point: a skip is a decision, a miss
   * is a day that cannot be relied on. The two call for opposite responses from the coach.
   */
  skippedAt: string | null;
  skipReason: string | null;
  headline: string;
  budget: number;
  warmupMin: number | null;
  isRest: boolean;
  exercises: PlannedExercise[];
  /** Muscle group to exercise count, for the chips. */
  groups: Record<string, number>;
}

export interface ActualDay {
  name: string;
  status: string;
  sets: number;
  minutes: number | null;
  attendanceOnly: boolean;
  /** True when no prescription produced it. */
  unplanned: boolean;
  representative: boolean;
}

export interface DayCell {
  date: string;
  /** ISO weekday, 1 Monday through 7 Sunday. */
  dow: number;
  dowLabel: string;
  isToday: boolean;
  isCheckin: boolean;
  planned: PlannedDay | null;
  actual: ActualDay | null;
  state: DayState;
}

const DOW_LABEL = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** ISO weekday from a date string, 1 Monday through 7 Sunday. */
export function isoDow(iso: string): number {
  const d = new Date(`${iso}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

export function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** The Monday of the week containing a date. */
export function mondayOf(iso: string): string {
  return addDays(iso, -(isoDow(iso) - 1));
}

function stateOf(planned: PlannedDay | null, actual: ActualDay | null, past: boolean): DayState {
  if (actual) {
    if (actual.attendanceOnly || actual.sets === 0) return "logged_no_sets";
    return "done";
  }
  if (planned?.isRest) return "rest";
  // Before the past check, deliberately: a day skipped in advance is still skipped, and
  // reading it as "planned" would keep offering a session the user has already declined.
  if (planned?.skippedAt) return "skipped";
  if (planned) return past ? "missed" : "planned";
  return "free";
}

/**
 * Seven cells, Monday to Sunday, for the week containing `anchorDate`.
 *
 * Weekdays are derived from each date rather than from a fixed array walked forward from
 * the plan's start. An earlier version assumed a plan always begins on a Monday; this one
 * does not — it is a mid-week replan starting on a Thursday — and the strip duly labelled
 * 3 December as "Mon" with today's outline on the wrong cell.
 *
 * Sessions are matched by date across the whole week rather than by `planned_session_id`,
 * because a session done outside the plan is exactly what a week overview should surface
 * and keying on the plan is what made one invisible.
 */
export function buildWeek(input: {
  anchorDate: string;
  today: string;
  checkinDow: number;
  planned: Array<PlannedDay & { date: string }>;
  actual: Array<ActualDay & { date: string }>;
}): DayCell[] {
  const monday = mondayOf(input.anchorDate);
  const out: DayCell[] = [];
  for (let i = 0; i < 7; i++) {
    const date = addDays(monday, i);
    const p = input.planned.find((x) => x.date === date) ?? null;
    const a = input.actual.find((x) => x.date === date) ?? null;
    out.push({
      date,
      dow: isoDow(date),
      dowLabel: DOW_LABEL[isoDow(date)],
      isToday: date === input.today,
      isCheckin: isoDow(date) === input.checkinDow,
      planned: p,
      actual: a,
      state: stateOf(p, a, date < input.today),
    });
  }
  return out;
}

/**
 * The lists under the strip.
 *
 * Today is included rather than lifted out, because the detail card is the selection and
 * no longer belongs to today specifically — so every chip has a matching row.
 */
export function groupWeek(week: ReadonlyArray<DayCell>, today: string) {
  return [
    {
      label: "Up next",
      rows: week.filter((c) => c.date >= today && c.planned && !c.actual),
    },
    {
      label: "Missed — still doable today",
      rows: week.filter((c) => c.state === "missed"),
    },
    { label: "Done this week", rows: week.filter((c) => c.actual) },
    { label: "Free days", rows: week.filter((c) => c.state === "free") },
  ].filter((g) => g.rows.length > 0);
}

/**
 * Which day the page opens on.
 *
 * Today when it has anything on it, then the next day with real training, then anything at
 * all. Landing on a rest day shows the reader nothing to act on, and landing fully
 * collapsed was the previous behaviour.
 */
export function defaultSelection(week: ReadonlyArray<DayCell>, today: string): string {
  const todayCell = week.find((c) => c.date === today);
  if (todayCell && todayCell.state !== "free") return todayCell.date;
  return (
    week.find((c) => c.date > today && c.planned && !c.planned.isRest && !c.actual)?.date ??
    week.find((c) => c.date > today && c.planned)?.date ??
    todayCell?.date ??
    week[0].date
  );
}

/**
 * The theme, split from the reasoning.
 *
 * The model writes session names like "Full Body — return from illness": the half before
 * the dash is the theme and belongs in a heading, the half after is reasoning and belongs
 * in a line beneath. One split turns a long name into a hierarchy, which is most of the
 * fix for a screen that was called scrolling text.
 */
export function theme(name: string): string {
  return name.split(/\s+[—–-]\s+/)[0].trim();
}

export function subtitle(name: string): string {
  const parts = name.split(/\s+[—–-]\s+/);
  return parts.length > 1 ? parts.slice(1).join(" — ").trim() : "";
}

/** Muscle groups a day trains, busiest first. */
export function groupLabel(groups: Record<string, number>): string {
  return Object.entries(groups)
    .sort((a, b) => b[1] - a[1])
    .map(([g]) => g)
    .join(" · ");
}
