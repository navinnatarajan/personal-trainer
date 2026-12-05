/**
 * The Review screen's derivations.
 *
 * Everything the dashboard shows beyond muscle balance, which lives in
 * lib/coach/muscle-balance.ts and is already tested. Pure, so the figures are verifiable
 * without a browser or a network call.
 */

export interface WeekRow {
  monday: string;
  logged: number;
  attendance: number;
  /** Null when no plan covered that week, so X/Y is not invented. */
  planned: number | null;
  /** ISO weekdays trained, for the day drill-down. */
  dows: number[];
}

export interface Consistency {
  weeks: WeekRow[];
  totalSessions: number;
  weeksElapsed: number;
  /** Sessions a week since the first one ever logged. */
  lifetimeRate: number;
  thisWeek: number;
  /** This week against the lifetime average. */
  vsLifetime: number;
}

function mondayOf(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  const dow = d.getUTCDay() === 0 ? 7 : d.getUTCDay();
  d.setUTCDate(d.getUTCDate() - (dow - 1));
  return d.toISOString().slice(0, 10);
}

function addWeeks(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n * 7);
  return d.toISOString().slice(0, 10);
}

/**
 * Consistency measured against the user's own record.
 *
 * A bar chart of sessions per week says how many; it does not say whether that is good.
 * The baseline is the lifetime rate from the first session ever logged to today, which is
 * the only honest comparison available — it is his own history rather than a population
 * average.
 *
 * Every week between the first session and today is included, including empty ones. A
 * missing week and a zero week look identical in a chart that only plots what exists, and
 * the zero weeks are the shape worth seeing: a fracture layoff and an illness.
 */
export function deriveConsistency(input: {
  sessions: Array<{ date: string; attendanceOnly: boolean }>;
  plannedByWeek: Record<string, number>;
  today: string;
}): Consistency {
  const { sessions, plannedByWeek, today } = input;
  if (!sessions.length) {
    return {
      weeks: [],
      totalSessions: 0,
      weeksElapsed: 1,
      lifetimeRate: 0,
      thisWeek: 0,
      vsLifetime: 0,
    };
  }

  const dates = sessions.map((s) => s.date).sort();
  const firstMonday = mondayOf(dates[0]);
  const thisMonday = mondayOf(today);

  const weeks: WeekRow[] = [];
  for (let cursor = firstMonday; cursor <= thisMonday; cursor = addWeeks(cursor, 1)) {
    const mine = sessions.filter((s) => mondayOf(s.date) === cursor);
    weeks.push({
      monday: cursor,
      logged: mine.filter((s) => !s.attendanceOnly).length,
      attendance: mine.filter((s) => s.attendanceOnly).length,
      // Only weeks a plan still exists for get a denominator. Inventing one from
      // availability would make every historical week a failure against a target never set.
      planned: plannedByWeek[cursor] ?? null,
      dows: [
        ...new Set(
          mine.map((s) => {
            const d = new Date(`${s.date}T00:00:00Z`).getUTCDay();
            return d === 0 ? 7 : d;
          }),
        ),
      ].sort((a, b) => a - b),
    });
  }

  const totalSessions = sessions.length;
  const weeksElapsed = Math.max(1, weeks.length);
  const lifetimeRate = totalSessions / weeksElapsed;
  const last = weeks[weeks.length - 1];
  const thisWeek = last ? last.logged + last.attendance : 0;

  return {
    weeks,
    totalSessions,
    weeksElapsed,
    lifetimeRate,
    thisWeek,
    vsLifetime: thisWeek - lifetimeRate,
  };
}

/**
 * A minimum span for a trend line.
 *
 * Scaling a chart to its own data range turns a half-pound change over fifteen weeks into
 * a mountain. Forcing a minimum span means flat data looks flat, which is the honest
 * reading and, for his weight, the actual finding.
 */
export function chartBounds(
  values: ReadonlyArray<number>,
  minSpan: number,
): { lo: number; hi: number } | null {
  if (!values.length) return null;
  let lo = Math.min(...values);
  let hi = Math.max(...values);
  const span = hi - lo;
  if (span < minSpan) {
    const pad = (minSpan - span) / 2;
    lo -= pad;
    hi += pad;
  }
  return { lo, hi };
}

/** Points on a 0..width, 0..height box, for an inline SVG polyline. */
export function plotPoints(
  values: ReadonlyArray<number>,
  bounds: { lo: number; hi: number },
  width: number,
  height: number,
): string {
  if (!values.length) return "";
  const span = bounds.hi - bounds.lo || 1;
  return values
    .map((v, i) => {
      const x = values.length > 1 ? (i / (values.length - 1)) * width : width / 2;
      const y = height - ((v - bounds.lo) / span) * height;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
}

/**
 * Turns per-exercise history into one entry per session, tagged with the muscle groups it
 * trained, which is the shape the principle checkers take.
 *
 * Grouping is by date rather than by session id because history imported from the
 * spreadsheet has no session rows of its own, and a review that silently skipped imported
 * weeks would report a thinner record than the one he actually has.
 *
 * Muscle group comes from the library, never from the exercise name: "Incline Press
 * (Hammer)" is not parseable and guessing it wrong puts a session in the wrong group.
 */
export function performedSessionGroups(input: {
  history: ReadonlyArray<{
    /** A Date from the history layer, or an ISO string. Both are accepted deliberately. */
    date: Date | string;
    exerciseId: string;
    sets: ReadonlyArray<unknown>;
  }>;
  groupById: ReadonlyMap<string, string>;
  since: string;
}): Array<{ date: string; dow: number; groups: string[]; isRest: boolean }> {
  const byDate = new Map<string, Set<string>>();
  for (const es of input.history) {
    // `date` arrives as a Date from the history layer. Formatting it with String() would
    // yield "Mon Dec 07 2026 ..." and every comparison below would be against nonsense.
    const date =
      es.date instanceof Date ? es.date.toISOString().slice(0, 10) : es.date.slice(0, 10);
    if (date < input.since || es.sets.length === 0) continue;
    const g = input.groupById.get(es.exerciseId);
    if (!g) continue;
    if (!byDate.has(date)) byDate.set(date, new Set());
    byDate.get(date)!.add(g);
  }
  return [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, gs]) => {
      const d = new Date(`${date}T00:00:00Z`).getUTCDay();
      return { date, dow: d === 0 ? 7 : d, groups: [...gs].sort(), isRest: false };
    });
}
