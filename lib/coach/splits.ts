/**
 * How many sessions, how long each one is, and which split that implies.
 *
 * Three inputs, and they bind in a particular order. The number of sessions decides the
 * split; the duration of those sessions decides whether the week can hold enough work at
 * all; and which days they fall on decides whether the same muscle group ends up trained
 * on consecutive days.
 *
 * Everything here is advice. Nothing blocks a plan — a guideline that refuses is a rule,
 * and these are explicitly not rules: the user can pick whatever split they want and the
 * app says in one line what it costs them.
 *
 * Pure, so every figure below is unit-tested rather than asserted in a prompt.
 */

export type Split = "full_body" | "upper_lower" | "push_pull_legs" | "coach_decides";

/* ------------------------------------------------------------------ *
 * Capacity
 * ------------------------------------------------------------------ */

/**
 * Exercises a session of a given length can hold.
 *
 * The two anchors come from COACH_SYSTEM, which has always said about four exercises in
 * thirty minutes and six in sixty, warmup inside the budget. Interpolated between them so
 * a 45-minute session is not forced into one bucket or the other.
 *
 * Worth knowing this is an assumption, not a measurement, and every capacity figure
 * inherits it. His logged rest intervals run 134 to 246 seconds against a prescribed 90,
 * which suggests four in thirty minutes is already optimistic rather than cautious.
 */
export function exercisesForBudget(minutes: number): number {
  if (minutes <= 30) return 4;
  if (minutes >= 60) return 6;
  return 4 + Math.round((minutes - 30) / 15);
}

/** House default. Changing it moves every capacity figure, so it lives in one place. */
export const SETS_PER_EXERCISE = 3;

/** Total working sets a week of these session lengths can hold. */
export function weeklyCapacity(dayBudgets: ReadonlyArray<number>): number {
  return dayBudgets.reduce((a, m) => a + exercisesForBudget(m) * SETS_PER_EXERCISE, 0);
}

/**
 * The thresholds capacity is judged against.
 *
 * Ten to twenty sets per muscle group per week is the usual hypertrophy range. Four primary
 * groups — chest, back, legs, shoulders — at the low end is the floor, and it is a floor
 * reached *before* arms or core get any direct work. Comfortable adds mid-range primaries
 * plus a little of each.
 */
export const PRIMARY_GROUPS = ["Chest", "Back", "Legs", "Shoulders"] as const;
export const MIN_SETS_PER_GROUP = 10;
export const MAX_SETS_PER_GROUP = 20;
export const CAPACITY_FLOOR = PRIMARY_GROUPS.length * MIN_SETS_PER_GROUP; // 40
export const CAPACITY_COMFORT = PRIMARY_GROUPS.length * 12 + 6 + 4; // 58

export type CapacityVerdict = "below_floor" | "meets_floor" | "comfortable";

export function capacityVerdict(sets: number): CapacityVerdict {
  if (sets < CAPACITY_FLOOR) return "below_floor";
  if (sets < CAPACITY_COMFORT) return "meets_floor";
  return "comfortable";
}

/* ------------------------------------------------------------------ *
 * The days-to-split table
 * ------------------------------------------------------------------ */

export interface SplitRecommendation {
  split: Split;
  /** How many times each muscle group gets trained, as a short label. */
  frequency: string;
  note: string;
}

/**
 * Sessions per week to split, with the arithmetic verified rather than quoted.
 *
 * Three days of full body gives each group three sessions, which is why three days does
 * not need a frequency compromise — the apparent conflict between "twice a week" and "not
 * on consecutive days" was really a conflict with running upper/lower on three days.
 *
 * Arms exceeding the target under push/pull/legs is a property rather than a miscount:
 * they are worked by every push day and every pull day.
 */
const TABLE: Record<number, SplitRecommendation> = {
  2: {
    split: "full_body",
    frequency: "each muscle 2×",
    note: "Two sessions is maintenance rather than growth. Full body makes both of them count.",
  },
  3: {
    split: "full_body",
    frequency: "each muscle 3×",
    note: "A strong minimum, and easy to recover from.",
  },
  4: {
    split: "upper_lower",
    frequency: "each muscle 2×",
    note: "The most common recommendation for recomposition.",
  },
  5: {
    split: "upper_lower",
    frequency: "each muscle about 2×",
    note: "Upper/lower with a third upper or a push/pull/legs hybrid, and more room for volume.",
  },
  6: {
    split: "push_pull_legs",
    frequency: "each muscle 2×",
    note: "Push/pull/legs twice over. High time commitment and fatigue is harder to manage.",
  },
  7: {
    split: "push_pull_legs",
    frequency: "each muscle 2×",
    note: "Seven sessions needs a deliberately easy day in it. Six is usually the better answer.",
  },
};

export function recommendSplit(sessionsPerWeek: number): SplitRecommendation {
  const n = Math.max(2, Math.min(7, Math.round(sessionsPerWeek)));
  return TABLE[n];
}

/** Human label for a split, for prompts and screens. */
export const SPLIT_LABEL: Record<Split, string> = {
  full_body: "Full body",
  upper_lower: "Upper / Lower",
  push_pull_legs: "Push / Pull / Legs",
  coach_decides: "Coach decides",
};

/* ------------------------------------------------------------------ *
 * Advice
 * ------------------------------------------------------------------ */

export interface Advice {
  /** Short enough to sit beside a form field. */
  headline: string;
  /** The reasoning, and what to do about it. */
  detail: string;
  severity: "info" | "caution";
}

/**
 * Whether the chosen split fits the number of sessions.
 *
 * Returns null when it fits, or when the user has left the choice to the coach — there is
 * nothing to warn about if nobody has overridden anything.
 */
export function splitAdvice(
  chosen: Split,
  sessionsPerWeek: number,
): Advice | null {
  if (chosen === "coach_decides") return null;
  const rec = recommendSplit(sessionsPerWeek);
  if (chosen === rec.split) return null;

  // Upper/lower on three days is the case worth naming explicitly: it is the combination
  // that makes twice-weekly frequency unreachable, and it is a common choice.
  if (chosen === "upper_lower" && sessionsPerWeek <= 3) {
    return {
      headline: `Upper/Lower on ${sessionsPerWeek} days gives each muscle 1.5 sessions a week.`,
      detail: `Full body would give each muscle ${sessionsPerWeek}. Upper/Lower starts to make sense at four sessions, where it gives everything twice.`,
      severity: "caution",
    };
  }
  if (chosen === "push_pull_legs" && sessionsPerWeek < 6) {
    return {
      headline: `Push/Pull/Legs on ${sessionsPerWeek} days trains each muscle about once.`,
      detail: `It needs six sessions to give everything twice. On ${sessionsPerWeek}, ${SPLIT_LABEL[
        rec.split
      ].toLowerCase()} would give ${rec.frequency.replace("each muscle ", "")}.`,
      severity: "caution",
    };
  }
  if (chosen === "full_body" && sessionsPerWeek >= 5) {
    return {
      headline: `Full body ${sessionsPerWeek} times a week is a lot of overlap.`,
      detail: `It works, but ${SPLIT_LABEL[rec.split].toLowerCase()} gives the same frequency with more room per muscle group and less daily fatigue.`,
      severity: "info",
    };
  }
  return {
    headline: `${SPLIT_LABEL[chosen]} on ${sessionsPerWeek} days is not the usual pairing.`,
    detail: `${SPLIT_LABEL[rec.split]} is the common choice at ${sessionsPerWeek} sessions — ${rec.frequency}. ${rec.note}`,
    severity: "info",
  };
}

/**
 * Whether the week can hold enough work, and what to do when it cannot.
 *
 * `otherBudgets` are the lengths of days that are available but not chosen, so the advice
 * can cost the specific fix rather than saying "train more".
 */
export function capacityAdvice(
  chosenBudgets: ReadonlyArray<number>,
  otherBudgets: ReadonlyArray<number> = [],
): Advice | null {
  const sets = weeklyCapacity(chosenBudgets);
  const verdict = capacityVerdict(sets);
  if (verdict !== "below_floor") return null;

  const fixes: string[] = [];

  // Adding the longest unused day is the cheapest real gain, so it is costed first.
  const best = [...otherBudgets].sort((a, b) => b - a)[0];
  if (best !== undefined) {
    fixes.push(`add one more day → ${weeklyCapacity([...chosenBudgets, best])}`);
  }

  // Swapping a short chosen day for a longer unused one: same session count, more work.
  const shortest = [...chosenBudgets].sort((a, b) => a - b)[0];
  if (best !== undefined && shortest !== undefined && best > shortest) {
    const swapped = [...chosenBudgets];
    swapped[swapped.indexOf(shortest)] = best;
    fixes.push(`move one session to a longer day → ${weeklyCapacity(swapped)}`);
  }

  // Lengthening what is already chosen, which needs no extra day.
  const extended = chosenBudgets.map((m) => (m < 45 ? 45 : m));
  if (weeklyCapacity(extended) > sets) {
    fixes.push(`stretch the short sessions to 45 minutes → ${weeklyCapacity(extended)}`);
  }

  return {
    headline: `${sets} sets a week. Four muscle groups at the minimum needs ${CAPACITY_FLOOR}.`,
    detail:
      `The split still works — it will just run fewer exercises per session. ` +
      (fixes.length ? `To clear the floor: ${fixes.join(", or ")}.` : ""),
    severity: "caution",
  };
}

/**
 * Whether the chosen days are spread enough for the split.
 *
 * Only matters for full body, where every session trains every group: two adjacent days
 * means the same group on consecutive days. Upper/lower and push/pull/legs alternate what
 * they train, so adjacency is not automatically a repeat.
 *
 * ISO weekdays, 1 Monday through 7 Sunday. Sunday followed by Monday is adjacent too, which
 * a naive difference misses.
 */
export function spacingAdvice(
  chosenDows: ReadonlyArray<number>,
  split: Split,
): Advice | null {
  if (split !== "full_body") return null;
  const days = [...new Set(chosenDows)].sort((a, b) => a - b);
  if (days.length < 2) return null;

  const adjacent: Array<[number, number]> = [];
  for (let i = 0; i < days.length; i++) {
    const a = days[i];
    const b = days[(i + 1) % days.length];
    // The wrap pair is only adjacent when the week actually closes, Sunday into Monday.
    const gap = i === days.length - 1 ? a === 7 && b === 1 ? 1 : 0 : b - a;
    if (gap === 1) adjacent.push([a, b]);
  }
  if (!adjacent.length) return null;

  const NAME = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const pairs = adjacent.map(([a, b]) => `${NAME[a]}–${NAME[b]}`).join(" and ");
  return {
    headline: `Full body on back-to-back days trains every muscle twice running (${pairs}).`,
    detail:
      "Spreading the sessions out — something like Mon, Wed, Fri — gives each group a day " +
      "to recover. If the days cannot move, a push/pull/legs rotation never repeats a " +
      "group, at the cost of training each one less often.",
    severity: "caution",
  };
}
