/**
 * Assembles the CoachContext from the database.
 *
 * The only impure part of lib/coach: it queries, then hands everything to the pure
 * functions in derive.ts and progression.ts. Keeping the queries here and the reasoning
 * there is what makes the reasoning testable without a database.
 *
 * Every query is scoped to one user and runs through a Supabase client carrying that
 * user's session, so row-level security applies. Nothing here should ever use the
 * service-role key.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import { progressionStates } from "../progression";
import { isTone } from "./tone";
import type { Exercise, ExerciseSession, ExerciseTarget, Unit } from "../types";
import {
  type BodyMetricRow,
  type PriorInstruction,
  type SessionRow,
  deriveMeasuredState,
  deriveObservedBehaviour,
  deriveUnmetInstructions,
  markStatementRecency,
} from "./derive";
import { activeRules } from "./rules";
import { parseWeeklyDays, resolveAvailability, sessionsThisWeek } from "./weekly-availability";
import type {
  ActivityFact,
  CoachContext,
  EpisodicMemory,
  GoalFacts,
  LoggedActivity,
} from "./types";

/** How far back the observed and episodic layers look. */
export const WINDOW_WEEKS = 4;

/**
 * Today's date in a given timezone, as YYYY-MM-DD.
 *
 * Never use `new Date().toISOString().slice(0, 10)` for this. That is UTC, so for the
 * hours between local midnight and UTC midnight it returns tomorrow — which silently
 * shifts the history window and can make the app disagree about which day "today" is.
 * Every user has `profiles.timezone` for this reason.
 */
export function todayInTimezone(timeZone: string, now = new Date()): string {
  // en-CA formats as YYYY-MM-DD, which is what we want.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export interface AssembleOptions {
  userId: string;
  /**
   * Today, as YYYY-MM-DD. Optional: when omitted it is computed from the profile's
   * timezone, which is almost always what you want. Pass it explicitly only to make a
   * call deterministic, as the tests do.
   */
  today?: string;
  /** The week number the upcoming plan will carry. */
  currentWeek: number;
  windowWeeks?: number;
}

export async function assembleCoachContext(
  db: SupabaseClient,
  opts: AssembleOptions,
): Promise<CoachContext> {
  const { userId, currentWeek } = opts;
  const windowWeeks = opts.windowWeeks ?? WINDOW_WEEKS;

  // Fetched together; they are independent and the round trips add up on a phone.
  const [profileRes, dayPrefRes, activityLogRes, exerciseRes, sessionRes, bodyRes, weekRes, activityRes, skippedRes, checkinRes] =
    await Promise.all([
      db
        .from("profiles")
        .select(
          "display_name, goals, lifecycle_stage, training_level, height_in, weight_lbs, sex, birth_year, equipment, gym_name, gym_type, style_preference, split_preference, durable_constraints, checkin_dow, timezone, tone, sessions_per_week",
        )
        .eq("id", userId)
        .maybeSingle(),

      db.from("day_preferences").select("dow, can_train, duration_min").eq("user_id", userId),

      // Logged activity, so the leg-press-after-PT rule has the dates it needs. Six weeks
      // is enough to answer "was yesterday PT" and to show a weekly pattern.
      db
        .from("activity_log")
        .select("date, kind, name, minutes")
        .eq("user_id", userId)
        .order("date", { ascending: false })
        .limit(60),

      db
        .from("exercises")
        .select(
          "id, name, muscle_group, unit, increment_lbs, preference, movement_type, equipment, exercise_targets(baseline_weight, next_target)",
        )
        .eq("user_id", userId),

      // Sessions with their sets. One query rather than N+1 per exercise.
      db
        .from("sessions")
        .select(
          "id, date, session_name, status, active_ms, reported_duration_min, representative, " +
            "set_logs(exercise_id, set_number, weight_lbs, reps, rir, logged_at)",
        )
        .eq("user_id", userId)
        .order("date", { ascending: true }),

      db
        .from("body_metrics")
        .select("date, weight_lbs, bodyfat_pct, waist_in")
        .eq("user_id", userId)
        .order("date", { ascending: true }),

      // Recent generated plans, for the episodic layer.
      db
        .from("week_plans")
        .select("week_number, starts_on, headline, raw_plan")
        .eq("user_id", userId)
        .order("week_number", { ascending: false })
        .limit(windowWeeks),

      db.from("user_activities").select("name, dows, intensity").eq("user_id", userId),

      // Days the user deliberately skipped. Without these every unperformed day looks the
      // same, and "I decided not to" and "I keep failing to" call for opposite responses.
      db
        .from("planned_sessions")
        .select("date, session_name, skip_reason")
        .eq("user_id", userId)
        .not("skipped_at", "is", null)
        .order("date", { ascending: false })
        .limit(20),

      db
        .from("checkins")
        .select("week_number, user_constraints, ai_summary")
        .eq("user_id", userId)
        .order("week_number", { ascending: false })
        .limit(windowWeeks),
    ]);

  for (const res of [profileRes, dayPrefRes, exerciseRes, sessionRes, bodyRes, weekRes, activityRes, skippedRes, checkinRes]) {
    if (res.error) throw res.error;
  }

  const profile = profileRes.data;
  if (!profile) {
    throw new Error(`No profile for user ${userId}. Onboarding has not been completed.`);
  }

  // The user's local date, not the server's and not UTC.
  const today = opts.today ?? todayInTimezone(profile.timezone ?? "UTC");

  // --- exercise library -----------------------------------------------------

  type ExRow = {
    id: string;
    name: string;
    muscle_group: string;
    unit: string;
    increment_lbs: number | string;
    preference: string;
    movement_type: string;
    equipment: string | null;
    exercise_targets: Array<{ baseline_weight: number | null; next_target: number | null }>;
  };
  const exRows = (exerciseRes.data ?? []) as unknown as ExRow[];

  const exercises: Exercise[] = exRows.map((r) => ({
    id: r.id,
    name: r.name,
    muscleGroup: r.muscle_group,
    equipment: r.equipment,
    unit: r.unit as Unit,
    incrementLbs: Number(r.increment_lbs),
  }));

  const targets: ExerciseTarget[] = exRows.map((r) => ({
    exerciseId: r.id,
    baselineWeight: num(r.exercise_targets?.[0]?.baseline_weight),
    nextTarget: num(r.exercise_targets?.[0]?.next_target),
  }));

  const nameById = new Map(exRows.map((r) => [r.id, r.name]));
  const excluded = exRows.filter((r) => r.preference === "excluded").map((r) => r.name);
  const anchors = exRows.filter((r) => r.preference === "anchor").map((r) => r.name);
  const favourites = exRows.filter((r) => r.preference === "favourite").map((r) => r.name);

  // --- sessions and sets ----------------------------------------------------

  type SessRow = {
    id: string;
    date: string;
    session_name: string | null;
    status: string;
    active_ms: number | string | null;
    reported_duration_min: number | null;
    representative: boolean | null;
    set_logs: Array<{
      exercise_id: string;
      set_number: number;
      weight_lbs: number | string;
      reps: number | null;
      rir: number | null;
      logged_at: string | null;
    }>;
  };
  const sessRows = (sessionRes.data ?? []) as unknown as SessRow[];

  const sessionRowsForDerive: SessionRow[] = sessRows.map((s) => ({
    date: s.date,
    sessionName: s.session_name,
    status: s.status,
    activeMs: num(s.active_ms),
    reportedDurationMin: s.reported_duration_min,
    plannedDurationMin: null,
  }));

  // One ExerciseSession per (session, exercise), which is the shape progression wants.
  const exerciseSessions: ExerciseSession[] = [];
  for (const s of sessRows) {
    if (s.status !== "completed") continue;
    const byExercise = new Map<string, SessRow["set_logs"]>();
    for (const set of s.set_logs ?? []) {
      const list = byExercise.get(set.exercise_id) ?? [];
      list.push(set);
      byExercise.set(set.exercise_id, list);
    }
    // Performed order, from the per-set timestamps the schema has always carried and
    // nothing has ever read. The first set of each exercise decides where that exercise
    // fell in the session, which is the thing that matters: the same weight runs 15-20%
    // lighter when it follows heavy work, and a model that cannot see the ordering reads
    // that as a strength decline.
    //
    // Only meaningful for sessions logged in the app. Imported history carries the import
    // timestamp, so every set shares one value and the ordering is noise — detected by
    // the whole session collapsing to a single instant, and reported as unknown rather
    // than as a confident wrong answer.
    const firstLoggedAt = new Map<string, number>();
    for (const [exerciseId, sets] of byExercise) {
      const times = sets
        .map((x) => (x.logged_at ? Date.parse(x.logged_at) : NaN))
        .filter((t) => !Number.isNaN(t));
      if (times.length) firstLoggedAt.set(exerciseId, Math.min(...times));
    }
    const distinct = new Set(firstLoggedAt.values());
    const ordered =
      distinct.size > 1
        ? [...firstLoggedAt.entries()].sort((a, b) => a[1] - b[1]).map(([id]) => id)
        : [];

    for (const [exerciseId, sets] of byExercise) {
      const idx = ordered.indexOf(exerciseId);
      exerciseSessions.push({
        exerciseId,
        date: new Date(`${s.date}T00:00:00Z`),
        // Absent on the row only for history written before the column existed, where
        // true is the right reading: nobody flagged those as unrepresentative.
        representative: s.representative ?? true,
        position: idx < 0 ? null : idx + 1,
        restSec: medianRestSec(sets),
        // The prescribed range is not stored on the log, so it is reconstructed from what
        // was achieved. Imperfect for imported history; planned_exercises supplies the
        // real target once plans are generated by the app.
        targetReps: inferTargetReps(sets),
        sets: sets.map((x) => ({
          setNumber: x.set_number,
          weightLbs: Number(x.weight_lbs),
          reps: x.reps,
          rir: x.rir,
        })),
      });
    }
  }

  // --- derived layers -------------------------------------------------------

  const dayPrefs = (dayPrefRes.data ?? []) as Array<{
    dow: number;
    can_train: boolean;
    duration_min: number | null;
  }>;
  // This week's availability, which may have been overridden at the check-in. The
  // override replaces the standing days for this week only — nothing here writes back to
  // day_preferences, and it is keyed by week number so it expires on its own.
  const thisWeekCheckin = ((checkinRes.data ?? []) as Array<{
    week_number: number;
    user_constraints: unknown;
  }>).find((c) => c.week_number === opts.currentWeek);

  const availability = resolveAvailability({
    standing: dayPrefs.map((d) => ({
      dow: d.dow,
      canTrain: d.can_train,
      durationMin: d.duration_min,
    })),
    weekly: parseWeeklyDays(thisWeekCheckin?.user_constraints),
  });

  // The most common budget across the days actually available this week: what "a normal
  // session" means for this week, not in general.
  const budgeted = modeOf(
    availability.days.map((d) => d.durationMin).filter((d): d is number => d !== null),
  );

  const observed = deriveObservedBehaviour(
    sessionRowsForDerive,
    today,
    windowWeeks,
    budgeted,
  );

  // PostgREST returns snake_case; the derivation layer speaks camelCase.
  const bodyRows: BodyMetricRow[] = (
    (bodyRes.data ?? []) as Array<{
      date: string;
      weight_lbs: number | string | null;
      bodyfat_pct: number | string | null;
      waist_in: number | string | null;
    }>
  ).map((r) => ({
    date: r.date,
    weightLbs: num(r.weight_lbs),
    bodyfatPct: num(r.bodyfat_pct),
    waistIn: num(r.waist_in),
  }));

  const measured = deriveMeasuredState(bodyRows, today, num(profile.height_in));

  const progression = progressionStates(exerciseSessions, exercises, targets);

  // --- episodic layer -------------------------------------------------------

  const weekPlans = (weekRes.data ?? []) as Array<{
    week_number: number;
    starts_on: string;
    headline: string | null;
    raw_plan: unknown;
  }>;

  const checkins = (checkinRes.data ?? []) as Array<{
    week_number: number;
    user_constraints: unknown;
    ai_summary: string | null;
  }>;

  const statementsRaised = markStatementRecency(
    checkins.flatMap((c) => extractStatements(c.week_number, c.user_constraints)),
    currentWeek,
  );

  const learned = await activeRules(db, userId);

  const episodic: EpisodicMemory = {
    unmetInstructions: deriveUnmetInstructions(
      buildInstructionHistory(weekPlans, exerciseSessions, nameById),
      currentWeek,
    ),
    // Populated by the consolidation pass, which is the only thing that can judge whether
    // a change the coach made actually worked.
    standingAdjustments: [],
    statementsRaised,
    // Verbatim prose from the latest week only. Four weeks invites the model to recycle
    // its own phrasing and buries the unmet instruction among dozens of lines.
    lastWeekNotes: extractNotes(weekPlans[0]?.raw_plan),
    rules: learned.map((r) => ({
      id: r.id,
      rule: r.rule,
      rationale: r.rationale,
      origin: r.origin,
      exerciseName: r.exerciseName,
      priority: r.priority,
    })),
  };

  // --- what may be programmed ----------------------------------------------

  const available = new Set(
    ((profile.equipment ?? []) as string[]).map((e) => e.toLowerCase()),
  );
  const withHistory = new Set(exerciseSessions.map((s) => s.exerciseId));

  const programmable = exRows
    .filter((r) => r.preference !== "excluded")
    // Equipment is a hard gate: a plan containing a lift you cannot load is worse than a
    // slightly worse plan. An exercise with no recorded equipment is allowed through —
    // absence of data is not evidence the gym lacks it.
    .filter((r) => !r.equipment || available.size === 0 || available.has(r.equipment.toLowerCase()))
    .map((r) => ({
      id: r.id,
      name: r.name,
      muscleGroup: r.muscle_group,
      unit: r.unit,
      incrementLbs: Number(r.increment_lbs),
      preference: r.preference,
      movementType: r.movement_type as "compound" | "accessory" | "core",
      hasHistory: withHistory.has(r.id),
    }));

  return {
    exerciseSessions,
    skippedDays: ((skippedRes.data ?? []) as Array<{
      date: string;
      session_name: string | null;
      skip_reason: string | null;
    }>).map((d) => ({
      date: d.date,
      name: d.session_name ?? "session",
      reason: d.skip_reason,
    })),
    loggedActivity: ((activityLogRes.data ?? []) as Array<{
      date: string;
      kind: string;
      name: string;
      minutes: number | null;
    }>).map((a) => ({
      date: a.date,
      kind: a.kind as LoggedActivity["kind"],
      name: a.name,
      minutes: a.minutes,
    })),
    identity: {
      sex: (profile.sex ?? null) as CoachContext["identity"]["sex"],
      heightIn: num(profile.height_in),
      birthYear: profile.birth_year ?? null,
    },
    environment: {
      gymType: (profile.gym_type ?? null) as CoachContext["environment"]["gymType"],
      equipment: (profile.equipment ?? []) as string[],
      gymName: profile.gym_name ?? null,
    },
    preferences: {
      stylePreference:
        (profile.style_preference ?? null) as CoachContext["preferences"]["stylePreference"],
      excluded,
      anchors,
      favourites,
      durableConstraints: profile.durable_constraints ?? null,
      tone: isTone(profile.tone) ? profile.tone : "professional",
    },
    goals: {
      ordered: (profile.goals ?? []) as string[],
      lifecycleStage: profile.lifecycle_stage,
      trainingLevel: profile.training_level,
      splitPreference:
        (profile.split_preference ?? "coach_decides") as GoalFacts["splitPreference"],
    },
    stated: {
      // The lower of what they committed to and what this week allows: four sessions
      // cannot go into two available days, and a six-day week is not what somebody who
      // said four meant.
      sessionsPerWeek: sessionsThisWeek(
        profile.sessions_per_week ?? null,
        availability.days.length,
      ),
      days: availability.days,
      availabilityOverridden: availability.overridden,
      plannedActivities: availability.activities,
      checkinDow: profile.checkin_dow,
    },
    activities: ((activityRes.data ?? []) as Array<{
      name: string;
      dows: number[] | null;
      intensity: string;
    }>).map((a) => ({
      name: a.name,
      dows: a.dows ?? [],
      intensity: a.intensity as ActivityFact["intensity"],
    })),
    measured,
    observed,
    episodic,
    progression,
    exerciseNames: Object.fromEntries(nameById),
    programmable,
    windowWeeks,
    generatedAt: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

/** Postgres numerics arrive as strings over PostgREST. */
function num(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function modeOf(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const counts = new Map<number, number>();
  for (const x of xs) counts.set(x, (counts.get(x) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
}

/**
 * Reconstructs the prescribed rep range from what was logged.
 *
 * Only needed for history imported without a plan. Uses the highest rep count achieved as
 * the top of the range, which is the conservative reading: it can under-state the target
 * and so decline to progress, never over-state it and award an unearned increase.
 */
/**
 * Reconstructs the rep target for history that carries no prescription, on the assumption
 * that the best set is the one that reached it.
 *
 * Rounded UP, and that direction is load-bearing. Reps are fractional — half reps are
 * logged deliberately — and two things break otherwise. `parseRepRange` only accepts
 * integers, so `String(9.5)` throws and takes plan generation down with it. And rounding
 * down would let a half rep clear the range it defined: a lone 9.5 would infer a target of
 * 9, satisfy it, and earn a weight increase that was not earned. Rounding up means a
 * fractional set can never clear its own inferred target.
 */
/**
 * Median seconds between consecutive sets of one exercise, or null when unknowable.
 *
 * Median rather than mean: one set logged late because the phone was in a bag should not
 * turn a 90-second rest into four minutes. Needs two timestamped sets to say anything.
 */
function medianRestSec(sets: Array<{ logged_at: string | null }>): number | null {
  const times = sets
    .map((x) => (x.logged_at ? Date.parse(x.logged_at) : NaN))
    .filter((t) => !Number.isNaN(t))
    .sort((a, b) => a - b);
  if (times.length < 2) return null;
  const gaps = times.slice(1).map((t, i) => (t - times[i]) / 1000);
  gaps.sort((a, b) => a - b);
  const mid = Math.floor(gaps.length / 2);
  const median =
    gaps.length % 2 === 1 ? gaps[mid] : (gaps[mid - 1] + gaps[mid]) / 2;
  /*
   * Implausibly short gaps are not rests.
   *
   * Zero means every set shares one timestamp, which is imported history. But a few
   * seconds is equally not a rest: it means the rows were written in a batch — a
   * back-filled session, a correction, a mis-tap — and reporting "rested about 1s" to the
   * coach as fact is worse than reporting nothing. Caught when three lateral raise sets
   * were back-filled on 4 Dec and the prompt duly announced a one-second rest.
   *
   * Ten seconds is the floor: nobody racks a weight, writes it down and starts again
   * inside that, so anything under it is an artefact of how the row was created rather
   * than a measurement of training.
   */
  const MIN_PLAUSIBLE_REST_SEC = 10;
  return median >= MIN_PLAUSIBLE_REST_SEC ? Math.round(median) : null;
}

function inferTargetReps(sets: Array<{ reps: number | null }>): string {
  const reps = sets.map((s) => s.reps).filter((r): r is number => typeof r === "number");
  if (reps.length === 0) return "8";
  return String(Math.ceil(Math.max(...reps)));
}

/** Pulls whatever the user wrote in a check-in out of its JSON blob. */
function extractStatements(
  weekNumber: number,
  constraints: unknown,
): Array<{ weekNumber: number; text: string }> {
  if (!constraints || typeof constraints !== "object") return [];
  const out: Array<{ weekNumber: number; text: string }> = [];
  for (const value of Object.values(constraints as Record<string, unknown>)) {
    if (typeof value === "string" && value.trim()) {
      out.push({ weekNumber, text: value.trim() });
    }
  }
  return out;
}

interface RawPlanShape {
  sessions?: Array<{
    session_name?: string;
    exercises?: Array<{ name?: string; coaching_note?: string; target_reps?: string }>;
  }>;
}

/** Coaching notes from a stored plan, flattened. */
function extractNotes(rawPlan: unknown): EpisodicMemory["lastWeekNotes"] {
  const plan = rawPlan as RawPlanShape | null;
  if (!plan?.sessions) return [];
  const out: EpisodicMemory["lastWeekNotes"] = [];
  for (const s of plan.sessions) {
    for (const e of s.exercises ?? []) {
      if (e.coaching_note) {
        out.push({
          session: s.session_name ?? "",
          exercise: e.name ?? null,
          note: e.coaching_note,
        });
      }
    }
  }
  return out;
}

/**
 * Pairs each prescription the coach made with whether the logs show it was satisfied.
 *
 * "Met" is defined the same way progression is: every working set reached the top of the
 * prescribed range. Using the same definition in both places is deliberate — an
 * instruction the user satisfied must never still read as outstanding.
 */
function buildInstructionHistory(
  weekPlans: Array<{ week_number: number; raw_plan: unknown }>,
  exerciseSessions: ReadonlyArray<ExerciseSession>,
  nameById: Map<string, string>,
): PriorInstruction[] {
  const out: PriorInstruction[] = [];

  for (const wp of weekPlans) {
    const plan = wp.raw_plan as RawPlanShape | null;
    if (!plan?.sessions) continue;

    for (const session of plan.sessions) {
      for (const ex of session.exercises ?? []) {
        if (!ex.name || !ex.coaching_note) continue;

        // Sessions logged for this exercise, most recent first.
        const logged = exerciseSessions
          .filter((s) => nameById.get(s.exerciseId) === ex.name)
          .sort((a, b) => b.date.getTime() - a.date.getTime());
        if (logged.length === 0) continue;

        const latest = logged[0];
        const top = topOfRange(ex.target_reps ?? latest.targetReps);
        const met =
          latest.sets.length > 0 &&
          latest.sets.every((s) => typeof s.reps === "number" && s.reps >= top);

        out.push({
          weekNumber: wp.week_number,
          exercise: ex.name,
          instruction: ex.coaching_note,
          met,
          outcome: `${Math.max(...latest.sets.map((s) => s.weightLbs))} x ${latest.sets
            .slice()
            .sort((a, b) => a.setNumber - b.setNumber)
            .map((s) => s.reps ?? "-")
            .join("/")}`,
        });
      }
    }
  }

  return out;
}

function topOfRange(targetReps: string): number {
  const m = targetReps.match(/(\d+)\s*(?:-\s*(\d+))?\s*\+?/);
  if (!m) return Number.POSITIVE_INFINITY;
  return Number(m[2] ?? m[1]);
}
