/**
 * Training principles, as checkable objects rather than prose in a prompt.
 *
 * The reason this is a layer and not more system-prompt text: a principle worth having is
 * usually checkable. "Train each group twice a week" is an assertion about a plan that code
 * can evaluate. "Bias conservative on anything loading the ankle" is not — that one belongs
 * in `coaching_rules`, which holds the user's own learned rules and stays separate.
 *
 * Each principle carries two optional checkers, and the pair is the whole idea:
 *
 *   checkPlan   — run against a generated week, before it is committed
 *   checkActual — run against what was performed, at the end of the week
 *
 * The same statement therefore guides design and reviews reality, which is what was asked
 * for, and it means no principle can be aspirational text that nothing tests.
 *
 * Nothing here blocks a plan. Findings are warnings the model is told to answer. A hard
 * block on frequency would make a three-day week unplannable, which is worse than an
 * imperfect plan.
 */
import {
  PRIMARY_GROUPS,
  capacityAdvice,
  recommendSplit,
  spacingAdvice,
  splitAdvice,
  weeklyCapacity,
  type Split,
} from "./splits";

/**
 * Groups that need at least one direct session a week, rather than two.
 *
 * Glutes is here rather than in PRIMARY_GROUPS on purpose. It is now a real group in the
 * library, so leaving it out of both tiers would make it invisible to every check — the
 * failure this list exists to prevent. Promoting it to primary would raise CAPACITY_FLOOR
 * from 40 sets to 50 for every user, including those who have never asked for glute work.
 * The right answer is tiering by goal, which arrives with the glute_focus goal; one direct
 * session a week is the honest floor until then.
 */
export const SECONDARY_GROUPS = ["Biceps", "Triceps", "Core", "Glutes"] as const;

/**
 * Narrows a tier to the groups this user can actually train.
 *
 * No list means no information, which is different from an empty one — an absent
 * `availableGroups` checks everything, an empty array checks nothing.
 */
function trainable(
  tier: ReadonlyArray<string>,
  available: ReadonlyArray<string> | undefined,
): ReadonlyArray<string> {
  if (!available) return tier;
  const set = new Set(available);
  return tier.filter((g) => set.has(g));
}

/** "a, b and c" — for statements built from the group lists rather than written twice. */
function joinWords(words: ReadonlyArray<string>): string {
  if (words.length <= 1) return words[0] ?? "";
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

export type Severity = "info" | "caution";

export interface Finding {
  /** Which principle produced this, so a warning is never anonymous. */
  principle: string;
  severity: Severity;
  message: string;
}

/** A session as the checkers see it: a date, and the muscle groups it trains. */
export interface SessionGroups {
  date: string;
  /** ISO weekday, 1 Monday through 7 Sunday. */
  dow: number;
  groups: string[];
  /** A rest day is exempt from most structural checks. */
  isRest: boolean;
}

export interface PlanCheckInput {
  sessions: SessionGroups[];
  sessionsPerWeek: number;
  split: Split;
  /** Session lengths of the days the plan actually uses. */
  dayBudgets: number[];
  /** Lengths of days that are available but unused, so advice can cost a fix. */
  unusedBudgets: number[];
  /**
   * Muscle groups the user can actually train, from their library.
   *
   * Omit to check every group. Passing it stops the checks reporting a gap the user has
   * no way to close: a library with no glute movement in it cannot produce glute work, so
   * "Glutes gets no direct work" would be a warning about the library disguised as a
   * warning about the plan, and the model would be told to answer something it cannot.
   */
  availableGroups?: ReadonlyArray<string>;
}

export interface ActualCheckInput {
  /** One entry per session performed, in the window being reviewed. */
  performed: SessionGroups[];
  weeks: number;
  /** As PlanCheckInput.availableGroups. Omit to review every group. */
  availableGroups?: ReadonlyArray<string>;
}

export interface Principle {
  slug: string;
  title: string;
  /** Rendered into the prompt. One sentence, imperative. */
  statement: string;
  /** Shown beside the title on screen. Why it is a principle at all. */
  rationale: string;
  /** `default` can be overridden with a reason; `guideline` is a nudge. */
  tier: "default" | "guideline";
  checkPlan?: (input: PlanCheckInput) => Finding[];
  checkActual?: (input: ActualCheckInput) => Finding[];
}

/* ------------------------------------------------------------------ *
 * helpers
 * ------------------------------------------------------------------ */

function countByGroup(sessions: ReadonlyArray<SessionGroups>): Map<string, number> {
  const out = new Map<string, number>();
  for (const s of sessions) {
    if (s.isRest) continue;
    for (const g of new Set(s.groups)) out.set(g, (out.get(g) ?? 0) + 1);
  }
  return out;
}

/**
 * Pairs of sessions on consecutive days that share a muscle group.
 *
 * Sorted by date rather than by weekday, so it works across a week boundary and does not
 * depend on the sessions arriving in order.
 */
function consecutiveRepeats(
  sessions: ReadonlyArray<SessionGroups>,
): Array<{ a: SessionGroups; b: SessionGroups; groups: string[] }> {
  const days = sessions
    .filter((s) => !s.isRest)
    .slice()
    .sort((x, y) => x.date.localeCompare(y.date));
  const out: Array<{ a: SessionGroups; b: SessionGroups; groups: string[] }> = [];
  for (let i = 0; i + 1 < days.length; i++) {
    const a = days[i];
    const b = days[i + 1];
    const gap =
      (Date.parse(`${b.date}T00:00:00Z`) - Date.parse(`${a.date}T00:00:00Z`)) / 86_400_000;
    if (gap !== 1) continue;
    const shared = [...new Set(a.groups)].filter((g) => b.groups.includes(g)).sort();
    if (shared.length) out.push({ a, b, groups: shared });
  }
  return out;
}

const DOW = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/* ------------------------------------------------------------------ *
 * the principles
 * ------------------------------------------------------------------ */

export const PRINCIPLES: Principle[] = [
  {
    slug: "group-frequency",
    title: "Train each major group twice a week",
    // Built from the same two lists the checkers iterate, so the sentence the model reads
    // cannot disagree with what is actually enforced. Adding a group to either list
    // rewrites this automatically.
    statement:
      `${joinWords(PRIMARY_GROUPS)} should each be trained at least twice in the week. ` +
      `${joinWords(SECONDARY_GROUPS)} need at least once directly; the compounds cover ` +
      "the rest.",
    rationale:
      "Two sessions a week beats one at the same total volume for muscle growth. It is the " +
      "single most consistent finding in the training-frequency literature.",
    tier: "default",
    checkPlan: ({ sessions, availableGroups }) => {
      const counts = countByGroup(sessions);
      const out: Finding[] = [];
      for (const g of trainable(PRIMARY_GROUPS, availableGroups)) {
        const n = counts.get(g) ?? 0;
        if (n < 2) {
          out.push({
            principle: "group-frequency",
            severity: n === 0 ? "caution" : "info",
            message:
              n === 0
                ? `${g} is not trained at all this week.`
                : `${g} is trained once this week. Twice is the target.`,
          });
        }
      }
      for (const g of trainable(SECONDARY_GROUPS, availableGroups)) {
        if ((counts.get(g) ?? 0) === 0) {
          out.push({
            principle: "group-frequency",
            severity: "info",
            message: `${g} gets no direct work this week.`,
          });
        }
      }
      return out;
    },
    checkActual: ({ performed, weeks, availableGroups }) => {
      const counts = countByGroup(performed);
      const out: Finding[] = [];
      for (const g of trainable(PRIMARY_GROUPS, availableGroups)) {
        const n = counts.get(g) ?? 0;
        const perWeek = n / Math.max(1, weeks);
        if (perWeek < 2) {
          out.push({
            principle: "group-frequency",
            severity: perWeek === 0 ? "caution" : "info",
            message:
              perWeek === 0
                ? `${g} was not trained at all in the last ${weeks} week${weeks === 1 ? "" : "s"}.`
                : `${g} averaged ${perWeek.toFixed(1)} sessions a week against a target of 2.`,
          });
        }
      }
      return out;
    },
  },

  {
    slug: "no-consecutive-same-group",
    title: "Leave a day between sessions for the same group",
    statement:
      "Do not train the same muscle group on consecutive days. A trained group needs " +
      "roughly 48 hours before it is worth loading again.",
    rationale:
      "Growth happens during recovery, not during the session. Back-to-back days on the " +
      "same group add fatigue without adding the stimulus that fatigue is supposed to buy.",
    tier: "default",
    checkPlan: ({ sessions }) =>
      consecutiveRepeats(sessions).map(({ a, b, groups }) => ({
        principle: "no-consecutive-same-group",
        severity: "caution" as Severity,
        message: `${groups.join(", ")} trained on both ${DOW[a.dow]} and ${DOW[b.dow]}, which are consecutive.`,
      })),
    checkActual: ({ performed }) =>
      consecutiveRepeats(performed).map(({ a, b, groups }) => ({
        principle: "no-consecutive-same-group",
        severity: "info" as Severity,
        message: `${groups.join(", ")} were trained on ${a.date.slice(5)} and ${b.date.slice(5)}, back to back.`,
      })),
  },

  {
    slug: "split-matches-sessions",
    title: "Let the number of sessions choose the split",
    statement:
      "Three days suits full body, four suits upper/lower, six suits push/pull/legs. " +
      "Follow the user's chosen split, but say in the week note where it costs them.",
    rationale:
      "A split is a way of distributing frequency across the days available. Upper/lower on " +
      "three days gives each muscle one and a half sessions; full body on the same three " +
      "gives three.",
    tier: "guideline",
    checkPlan: ({ split, sessionsPerWeek }) => {
      const a = splitAdvice(split, sessionsPerWeek);
      return a
        ? [{ principle: "split-matches-sessions", severity: a.severity, message: a.headline }]
        : [];
    },
  },

  {
    slug: "weekly-capacity",
    title: "The week has to hold enough work",
    statement:
      "Four major groups at ten sets each is forty working sets a week. Sessions that " +
      "cannot hold that need either another day or more minutes.",
    rationale:
      "Frequency without volume does not grow anything. Three thirty-minute sessions hold " +
      "about 36 sets, which is short of the floor before arms or core are counted.",
    tier: "guideline",
    checkPlan: ({ dayBudgets, unusedBudgets }) => {
      const a = capacityAdvice(dayBudgets, unusedBudgets);
      return a
        ? [{ principle: "weekly-capacity", severity: a.severity, message: a.headline }]
        : [];
    },
  },

  {
    slug: "spread-the-days",
    title: "Spread the training days out",
    statement:
      "On a full-body split, put a rest day between sessions — Mon, Wed, Fri rather than " +
      "Fri, Sat, Sun.",
    rationale:
      "Full body trains everything every session, so two sessions on consecutive days means " +
      "every muscle group worked twice running.",
    tier: "guideline",
    checkPlan: ({ sessions, split }) => {
      const a = spacingAdvice(
        sessions.filter((s) => !s.isRest).map((s) => s.dow),
        split,
      );
      return a ? [{ principle: "spread-the-days", severity: a.severity, message: a.headline }] : [];
    },
  },
];

/** Every finding a generated plan produces, in principle order. */
export function checkPlanAgainstPrinciples(input: PlanCheckInput): Finding[] {
  return PRINCIPLES.flatMap((p) => p.checkPlan?.(input) ?? []);
}

/** Every finding the performed week produces. */
/** One muscle group's weekly frequency against the target the principles set. */
export interface GroupFrequency {
  group: string;
  /** Sessions a week, averaged over the window. */
  perWeek: number;
  /** 2 for a primary group, 1 for a secondary one. */
  target: number;
  tier: "primary" | "secondary";
  met: boolean;
}

export const PRIMARY_TARGET = 2;
export const SECONDARY_TARGET = 1;

/**
 * The same counts `checkActual` turns into sentences, returned as numbers.
 *
 * Exists so the Review screen can draw frequency against target instead of printing
 * "Chest averaged 1.3 sessions a week against a target of 2" eight times. Built from the
 * same tier lists and the same `countByGroup` as the checker, so a bar and a finding can
 * never disagree about the same week.
 *
 * Ordered primary groups first, then secondary, each by how far short they fall — the
 * group needing attention is at the top of its tier rather than wherever the alphabet put
 * it.
 */
export function groupFrequency(input: ActualCheckInput): GroupFrequency[] {
  const { performed, weeks, availableGroups } = input;
  const counts = countByGroup(performed);
  const span = Math.max(1, weeks);

  const rows: GroupFrequency[] = [];
  for (const [tier, list, target] of [
    ["primary", trainable(PRIMARY_GROUPS, availableGroups), PRIMARY_TARGET],
    ["secondary", trainable(SECONDARY_GROUPS, availableGroups), SECONDARY_TARGET],
  ] as const) {
    for (const group of list) {
      const perWeek = (counts.get(group) ?? 0) / span;
      rows.push({
        group,
        // One decimal: the underlying figure is a mean over weeks, and more precision
        // would imply a measurement nobody made.
        perWeek: Math.round(perWeek * 10) / 10,
        target,
        tier,
        met: perWeek >= target,
      });
    }
  }

  const tierRank = (t: string) => (t === "primary" ? 0 : 1);
  return rows.sort(
    (a, b) =>
      tierRank(a.tier) - tierRank(b.tier) ||
      a.perWeek / a.target - b.perWeek / b.target ||
      a.group.localeCompare(b.group),
  );
}

export function checkActualAgainstPrinciples(input: ActualCheckInput): Finding[] {
  return PRINCIPLES.flatMap((p) => p.checkActual?.(input) ?? []);
}

/**
 * The principles as prompt text.
 *
 * One source for what the rules are: this replaces the prose that used to carry them, so
 * the statement the model reads and the statement the validator enforces cannot drift.
 */
export function renderPrinciples(): string {
  const lines = ["## Training principles", ""];
  lines.push(
    "These are the standing principles behind every week. Follow them unless the user's " +
      "own rules or a medical limit says otherwise, and when you cannot, say so in the week " +
      "note rather than quietly ignoring one.",
    "",
  );
  for (const p of PRINCIPLES) {
    lines.push(`**${p.title}.** ${p.statement}`);
    lines.push(`  *Why:* ${p.rationale}`);
    lines.push("");
  }
  // The capacity figures come from exercisesForBudget, so a reader can check them.
  lines.push(
    `For reference: a 30-minute session holds about 4 exercises and a 60-minute one about 6, ` +
      `at 3 sets each. That is ${weeklyCapacity([30, 30, 30])} sets for three short sessions ` +
      `and ${weeklyCapacity([30, 30, 60, 60])} for four with a long weekend.`,
    "",
  );
  return lines.join("\n");
}

/** What the recommendation is for a given week shape, for display beside a form. */
export { recommendSplit, splitAdvice, capacityAdvice, spacingAdvice };
