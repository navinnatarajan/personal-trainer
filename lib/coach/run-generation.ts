/**
 * Owns the lifecycle of one plan generation.
 *
 * Generation takes around 70 seconds. Holding a request open that long works on a laptop
 * and fails on a phone, where the browser suspends background tabs as soon as the screen
 * locks or the user switches apps — which is the device this is for. So the database is
 * the handoff: this writes a `generating` row, does the work, and writes the result back.
 * The UI polls that row and never depends on one connection surviving.
 *
 * Uses a service-role client deliberately: the work continues after the request that
 * started it has returned, so there is no user session to carry. Every query is therefore
 * scoped to an explicit userId rather than relying on RLS, and that scoping is this
 * module's responsibility.
 */

import Anthropic from "@anthropic-ai/sdk";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { assembleCoachContext, todayInTimezone } from "./assemble";
import {
  checkShape,
  planSession,
  planWeekShape,
  writeWeekNote,
  type WeekShape,
} from "./stages";
import { applyPlanOverlay, type PlanChange, type PlanSession } from "./plan-overlay";
import { generateWeekPlan, validatePlan, type PlannedSession, type WeekPlan } from "./generate-plan";

/**
 * How long a `generating` row may sit before it is presumed dead.
 *
 * Generation measures ~70s, so 6 minutes is a wide margin. This matters because a partial
 * unique index allows only one in-flight generation per user: without a reclaim, a crashed
 * worker would lock the user out of generating ever again.
 */

/**
 * Longest a single generation may run before being abandoned.
 *
 * Measured: a real week takes 70–110s at medium effort. Four minutes is generous headroom,
 * not an expectation.
 */
const GENERATION_TIMEOUT_MS = 4 * 60 * 1000;

/**
 * Derived from the timeout rather than set beside it.
 *
 * A generation that is still `generating` a minute past the point it would have timed out
 * itself is not slow, it is gone — the process that was going to write the result is not
 * coming back. Two independent magic numbers here would eventually contradict each other.
 */
export const STALE_GENERATION_MS = GENERATION_TIMEOUT_MS + 60 * 1000;

export function serviceClient(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error(
      "Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY. Run `npm run check:env`.",
    );
  }
  return createClient(url, key, { auth: { persistSession: false } });
}

/**
 * Keeps an error message safe to store and useful to read.
 *
 * SDK errors do not embed credentials, but they are not guaranteed not to, and this string
 * is shown back to the user. Truncate, collapse whitespace, and redact anything
 * key-shaped — defence in depth on a field whose contents come from a third party.
 */
export function sanitiseError(message: string): string {
  return message
    .replace(/\b(sk-ant-[\w-]+|sb_(secret|publishable)_[\w-]+|eyJ[\w-]+\.[\w-]+\.[\w-]+)/g, "[redacted]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 500);
}

export interface StartResult {
  ok: boolean;
  weekPlanId?: string;
  error?: string;
}

/**
 * Releases generations that have been in flight implausibly long.
 *
 * Called before starting a new one. Marks them failed rather than deleting, so the user
 * sees that something went wrong instead of finding the attempt silently vanished.
 */
export async function reclaimStaleGenerations(
  db: SupabaseClient,
  userId: string,
  now = new Date(),
): Promise<number> {
  const cutoff = new Date(now.getTime() - STALE_GENERATION_MS).toISOString();

  const { data, error } = await db
    .from("week_plans")
    .update({
      status: "failed",
      generation_error:
        "Generation stopped unexpectedly and was abandoned. Nothing was saved — try again.",
      generation_finished_at: now.toISOString(),
    })
    .eq("user_id", userId)
    .eq("status", "generating")
    .lt("generation_started_at", cutoff)
    .select("id");

  if (error) throw error;
  return data?.length ?? 0;
}

/**
 * Starts a generation and returns as soon as the row exists.
 *
 * The caller is expected not to await `work` — it continues in the background and the UI
 * discovers the outcome by polling. Returning the id before any model call means the user
 * sees a "generating" screen immediately rather than a hung button.
 */
export async function startGeneration(opts: {
  userId: string;
  weekNumber: number;
  weekStart: string;
  /** Defaults to a full week. Set explicitly when replanning part of one. */
  weekEnd?: string;
  notes: string | null;
  /** Injected in tests. */
  db?: SupabaseClient;
  anthropic?: Anthropic;
  /**
   * Run the generation in this process instead of leaving it to the route handler.
   *
   * For tests and scripts only. In the app the work belongs to the route, because a
   * promise left running after a Server Action returns is killed with the instance.
   */
  runInline?: boolean;
}): Promise<{ result: StartResult; work: Promise<void> }> {
  const db = opts.db ?? serviceClient();

  try {
    await reclaimStaleGenerations(db, opts.userId);
  } catch (err) {
    return {
      result: { ok: false, error: sanitiseError(asMessage(err)) },
      work: Promise.resolve(),
    };
  }

  // The partial unique index enforces one in-flight generation per user, so a double tap
  // fails here rather than billing twice or racing two writers at the same week.
  const { data: created, error: insertError } = await db
    .from("week_plans")
    .insert({
      user_id: opts.userId,
      week_number: opts.weekNumber,
      starts_on: opts.weekStart,
      ends_on: opts.weekEnd ?? addDays(opts.weekStart, 6),
      status: "generating",
      generation_started_at: new Date().toISOString(),
      model_used: "claude-opus-5",
    })
    .select("id")
    .single();

  if (insertError) {
    const duplicate = insertError.code === "23505";
    return {
      result: {
        ok: false,
        error: duplicate
          ? "A plan is already being generated. Give it a minute."
          : sanitiseError(insertError.message),
      },
      work: Promise.resolve(),
    };
  }

  const weekPlanId = created.id as string;

  /*
   * The row, and nothing else.
   *
   * It used to return `work` — a promise the caller detached with `void`. That cannot
   * survive on serverless: the action responds, the instance freezes, and the work that
   * was going to write the plan is killed with no trace. The caller now asks the route
   * handler to do it, inside a request that stays open.
   *
   * `work` is kept for the integration tests, which run in a process nobody freezes, and
   * is resolved rather than started so no production caller can accidentally rely on it.
   */
  return {
    result: { ok: true, weekPlanId },
    work: opts.runInline === true
      ? runGeneration({ ...opts, db, weekPlanId })
      : Promise.resolve(),
  };
}

/**
 * Steps the client should expect: the shape, each session, the note.
 *
 * The shape retry is deliberately not counted. It was, inferred from whether warnings were
 * present — and a successful retry clears them, so the total went from 7 back to 6 and the
 * progress bar moved backwards mid-generation. A bar that pauses is honest; one that
 * reverses is a bug the user can see.
 */
function stepTotal(shape: WeekShape): number {
  return 1 + shape.days.filter((d) => !d.is_rest).length + 1;
}

export interface AdvanceResult {
  ok: boolean;
  error?: string;
  done: boolean;
  /** What was just completed, for the progress line. */
  stage?: "shape" | "session" | "note";
  step?: number;
  total?: number;
  weekPlanId?: string;
}

/**
 * Performs exactly ONE stage of a generation and persists it.
 *
 * Called repeatedly by the client. One stage per request is the whole point: the host caps
 * a function at 60 seconds and a complete generation is 89-108s, so the only way to finish
 * on this plan is to stop asking a single request to do all of it.
 *
 * Resumable by construction, which is a second benefit rather than the goal: progress is
 * in the row, so a dropped connection or a killed function costs one step instead of the
 * week. Calling it again picks up where it stopped.
 */
export async function advanceGeneration(
  db: SupabaseClient,
  userId: string,
  client?: Anthropic,
): Promise<AdvanceResult> {
  const { data: row, error } = await db
    .from("week_plans")
    .select(
      "id, week_number, starts_on, ends_on, status, generation_stage, generation_shape, raw_plan, warnings",
    )
    .eq("user_id", userId)
    .eq("status", "generating")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) return { ok: false, done: true, error: sanitiseError(error.message) };
  if (!row) return { ok: false, done: true, error: "Nothing is waiting to be generated." };

  const weekPlanId = row.id as string;
  const weekNumber = row.week_number as number;
  const weekStart = row.starts_on as string;
  const weekEnd = row.ends_on as string;

  const { data: checkin } = await db
    .from("checkins")
    .select("notes")
    .eq("user_id", userId)
    .eq("week_number", weekNumber)
    .maybeSingle();
  const notes = (checkin?.notes ?? null) as string | null;

  const fail = async (message: string): Promise<AdvanceResult> => {
    await db
      .from("week_plans")
      .update({
        status: "failed",
        generation_error: sanitiseError(message),
        generation_finished_at: new Date().toISOString(),
      })
      .eq("id", weekPlanId);
    return { ok: false, done: true, error: sanitiseError(message), weekPlanId };
  };

  try {
    const context = await assembleCoachContext(db, { userId, currentWeek: weekNumber });
    const stage = (row.generation_stage ?? null) as string | null;

    /*
     * ---- stage 1: the shape ----------------------------------------------
     *
     * Exactly one model call per request, and the retry is its own request rather than a
     * second call inside this one. Measured why: a shape call plus its retry in one
     * handler took 68.8s against a 60s cap — the two calls were individually fine and the
     * request was not. One call per step is the invariant that keeps every request inside
     * the cap, whatever any single stage decides to do.
     */
    if (stage === null) {
      const shaped = await planWeekShape({
        context, weekStart, weekEnd, weekNumber, notes, client,
      });
      const problems = checkShape(shaped.value, context);

      const { error: writeError } = await db
        .from("week_plans")
        .update({
          // A failed check earns one more attempt, as its own step.
          generation_stage: problems.length ? "shape_retry" : "sessions",
          generation_shape: shaped.value,
          headline: shaped.value.headline,
          warnings: problems,
        })
        .eq("id", weekPlanId);
      if (writeError) return fail(writeError.message);

      return {
        ok: true, done: false, stage: "shape", step: 1,
        total: stepTotal(shaped.value), weekPlanId,
      };
    }

    /*
     * ---- stage 1b: one retry of the shape --------------------------------
     *
     * Group frequency and consecutive-day violations are properties of the shape rather
     * than of exercise selection, so this is the cheap place to catch them: a failed check
     * costs one ~20s call instead of two minutes of session work that would be discarded.
     */
    if (stage === "shape_retry") {
      const previous = row.generation_shape as WeekShape | null;
      const previousProblems = ((row.warnings ?? []) as string[]).slice();

      const second = await planWeekShape({
        context, weekStart, weekEnd, weekNumber, notes, client,
        previousProblems,
      });
      const secondProblems = checkShape(second.value, context);

      // Keep the retry only if it is actually better. A second attempt that breaks
      // different rules is not an improvement, and preferring the newer one regardless
      // would make the behaviour impossible to reason about.
      const better = !previous || secondProblems.length < previousProblems.length;
      const shape = better ? second.value : previous;
      const problems = better ? secondProblems : previousProblems;

      const { error: writeError } = await db
        .from("week_plans")
        .update({
          generation_stage: "sessions",
          generation_shape: shape,
          headline: shape!.headline,
          warnings: problems,
        })
        .eq("id", weekPlanId);
      if (writeError) return fail(writeError.message);

      // Still step 1: the retry replaces the shape rather than adding to the week.
      return {
        ok: true, done: false, stage: "shape", step: 1,
        total: stepTotal(shape!), weekPlanId,
      };
    }

    const shape = row.generation_shape as WeekShape | null;
    if (!shape) return fail("The week's shape is missing, so the rest cannot be built.");

    const trainingDays = shape.days.filter((d) => !d.is_rest);
    const total = stepTotal(shape);
    const built = ((row.raw_plan as { sessions?: unknown[] } | null)?.sessions ?? []) as Array<
      PlannedSession
    >;

    // ---- stage 2: one session per call -------------------------------------
    if (stage === "sessions" && built.length < trainingDays.length) {
      const day = trainingDays[built.length];
      const filled = await planSession({
        context, weekStart, weekEnd, weekNumber, notes, shape, day, client,
        alreadyPlanned: built.map((s) => ({ dow: s.dow, names: s.exercises.map((e) => e.name) })),
      });

      const session: PlannedSession = {
        dow: day.dow,
        date: day.date,
        session_name: day.session_name,
        time_budget_min: day.time_budget_min,
        warmup_min: day.warmup_min,
        warmup_note: day.warmup_note,
        headline: day.headline,
        exercises: filled.value.exercises,
      };

      const sessions = [...built, session];
      const { error: writeError } = await db
        .from("week_plans")
        .update({
          raw_plan: { headline: shape.headline, week_note: "", sessions },
          generation_stage: sessions.length === trainingDays.length ? "note" : "sessions",
        })
        .eq("id", weekPlanId);
      if (writeError) return fail(writeError.message);

      return {
        ok: true, done: false, stage: "session",
        step: 1 + sessions.length, total, weekPlanId,
      };
    }

    // ---- stage 3: the week note, then the plan is a draft ------------------
    const plan: WeekPlan = {
      headline: shape.headline,
      week_note: "",
      sessions: built,
    };
    const findings = validatePlan(plan, context);
    const note = await writeWeekNote({
      context, weekStart, weekEnd, weekNumber, notes, shape, client,
      sessions: built.map((s) => ({
        dow: s.dow,
        session_name: s.session_name,
        names: s.exercises.map((e) => e.name),
      })),
      findings,
    });

    const { error: writeError } = await db
      .from("week_plans")
      .update({
        status: "draft",
        generation_stage: "done",
        raw_plan: { ...plan, week_note: note.value },
        notes: note.value,
        warnings: findings.map(sanitiseError),
        generation_source: "model",
        generation_finished_at: new Date().toISOString(),
      })
      .eq("id", weekPlanId);
    if (writeError) return fail(writeError.message);

    return { ok: true, done: true, stage: "note", step: total, total, weekPlanId };
  } catch (err) {
    return fail(err instanceof Error ? err.message : "The plan request failed.");
  }
}

/**
 * Picks up the row `startGeneration` created and runs it to completion.
 *
 * Called from the route handler, where the request is still open and the instance will not
 * be frozen. Everything comes from the row and the stored check-in, so a retry cannot
 * change the inputs and the client cannot name a different week than the one it was shown.
 *
 * Safe to call twice: the second caller finds the row no longer `generating` and declines.
 */
export async function resumeGeneration(
  db: SupabaseClient,
  userId: string,
): Promise<{ ok: true; weekPlanId: string } | { ok: false; error: string }> {
  const { data: row, error } = await db
    .from("week_plans")
    .select("id, week_number, starts_on, ends_on, status")
    .eq("user_id", userId)
    .eq("status", "generating")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) return { ok: false, error: sanitiseError(error.message) };
  if (!row) return { ok: false, error: "Nothing is waiting to be generated." };

  // The user's own words from this check-in. Read here rather than passed in so the route
  // takes no input at all from the client.
  const { data: checkin } = await db
    .from("checkins")
    .select("notes")
    .eq("user_id", userId)
    .eq("week_number", row.week_number)
    .maybeSingle();

  await runGeneration({
    userId,
    weekNumber: row.week_number as number,
    weekStart: row.starts_on as string,
    weekEnd: row.ends_on as string,
    notes: (checkin?.notes ?? null) as string | null,
    weekPlanId: row.id as string,
    db,
  });

  return { ok: true, weekPlanId: row.id as string };
}

/**
 * Does the actual work and records the outcome.
 *
 * Never throws: a rejected background promise would be an unhandled rejection with no UI
 * consequence, leaving the row at `generating` until the staleness sweep. Every failure
 * path writes `failed` with a readable reason instead.
 */
async function runGeneration(opts: {
  userId: string;
  weekNumber: number;
  weekStart: string;
  weekEnd?: string;
  notes: string | null;
  weekPlanId: string;
  db: SupabaseClient;
  anthropic?: Anthropic;
}): Promise<void> {
  const { db, weekPlanId } = opts;

  try {
    const context = await assembleCoachContext(db, {
      userId: opts.userId,
      currentWeek: opts.weekNumber,
    });

    const generated = await withTimeout(
      generateWeekPlan({
        context,
        weekStart: opts.weekStart,
        weekEnd: opts.weekEnd,
        weekNumber: opts.weekNumber,
        thisWeekNotes: opts.notes,
        client: opts.anthropic,
      }),
      GENERATION_TIMEOUT_MS,
    );

    const { error } = await db
      .from("week_plans")
      .update({
        // `draft` rather than `active`: the user reviews before anything is committed.
        status: "draft",
        headline: generated.plan.headline,
        notes: generated.plan.week_note,
        raw_plan: generated.plan,
        generation_source: generated.source,
        generation_error: generated.fallbackReason
          ? sanitiseError(generated.fallbackReason)
          : null,
        warnings: generated.warnings.map(sanitiseError),
        generation_finished_at: new Date().toISOString(),
      })
      .eq("id", weekPlanId);

    if (error) throw error;
  } catch (err) {
    await db
      .from("week_plans")
      .update({
        status: "failed",
        generation_error: sanitiseError(asMessage(err)),
        generation_finished_at: new Date().toISOString(),
      })
      .eq("id", weekPlanId);
  }
}

export interface GenerationStatus {
  weekPlanId: string;
  status: "generating" | "draft" | "active" | "failed" | "completed" | "superseded";
  /** Seconds since generation began, for honest progress rather than a bare spinner. */
  elapsedSec: number | null;
  plan: WeekPlan | null;
  source: string | null;
  error: string | null;
  warnings: string[];
  weekNumber: number;
  startsOn: string;
}

/** The current state of a user's most recent plan, or null if they have none. */
export async function getGenerationStatus(
  db: SupabaseClient,
  userId: string,
  now = new Date(),
): Promise<GenerationStatus | null> {
  /*
   * Reclaim before reading, which is the fix for a screen that counted to 1257 seconds.
   *
   * This function is what the polling UI calls. `reclaimStaleGenerations` existed with a
   * sensible threshold and was called from exactly one place — starting a *new* generation
   * — so a generation whose process had died stayed `generating` for ever: the UI polled a
   * row nothing would ever change, and the only thing that could have rescued it was an
   * action the UI will not offer while a generation is in flight. A deadlock made of two
   * reasonable decisions.
   *
   * Reclaiming on read closes it. Worst case this marks a genuinely slow generation failed
   * one minute past its own timeout, and the row says so rather than lying about progress.
   */
  await reclaimStaleGenerations(db, userId, now);

  const { data, error } = await db
    .from("week_plans")
    .select(
      "id, status, week_number, starts_on, raw_plan, generation_source, generation_error, generation_started_at, warnings",
    )
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  if (!data) return null;

  /*
   * Draft-plan amendments, folded in before the plan is handed to the screen.
   *
   * Applied here rather than in the component so that there is exactly one answer to
   * "what does this plan say": the same overlay runs at commit time, and if display and
   * commit computed it separately they would eventually disagree — the user would approve
   * one week and get another.
   */
  let plan = (data.raw_plan ?? null) as WeekPlan | null;
  if (plan?.sessions?.length && data.status === "draft") {
    const { data: edits, error: editError } = await db
      .from("plan_exercise_changes")
      .select(
        "session_date, change, sort_order, target_weight, target_reps, rest_sec, sets, " +
          "coaching_note, " +
          "exercises!plan_exercise_changes_exercise_id_fkey(name), " +
          "replaces:exercises!plan_exercise_changes_replaces_exercise_id_fkey(name)",
      )
      .eq("week_plan_id", data.id)
      .eq("user_id", userId);
    // Thrown, not swallowed. A silently dropped overlay shows the user the model's plan
    // while the committed plan would carry their edits — which is how the session logger
    // bug let a real workout be logged against swapped-away exercises.
    if (editError) throw editError;

    if (edits?.length) {
      plan = {
        ...plan,
        sessions: applyPlanOverlay(
          plan.sessions as unknown as PlanSession[],
          toPlanChanges(edits),
        ),
      } as WeekPlan;
    }
  }

  const started = data.generation_started_at
    ? new Date(data.generation_started_at).getTime()
    : null;

  return {
    weekPlanId: data.id,
    status: data.status,
    elapsedSec: started ? Math.max(0, Math.round((now.getTime() - started) / 1000)) : null,
    plan,
    source: data.generation_source ?? null,
    error: data.generation_error ?? null,
    warnings: (data.warnings ?? []) as string[],
    weekNumber: data.week_number,
    startsOn: data.starts_on,
  };
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

/**
 * The Monday of the week a plan should cover.
 *
 * Derived from the user's timezone, never `toISOString()` — that is UTC, and between local
 * midnight and UTC midnight it returns tomorrow, which would silently plan the wrong week.
 */
export function nextWeekStart(timezone: string, now = new Date()): string {
  const today = todayInTimezone(timezone, now);
  const d = new Date(`${today}T00:00:00Z`);
  const dow = d.getUTCDay() === 0 ? 7 : d.getUTCDay();
  // Monday of the current week if today is Monday, otherwise the coming Monday.
  const daysUntilMonday = dow === 1 ? 0 : 8 - dow;
  return addDays(today, daysUntilMonday);
}

export interface PlanWindow {
  start: string;
  end: string;
  /** True when replanning a week already under way, so it covers only what is left. */
  partial: boolean;
  /** Days the plan actually spans, which is 7 only for a full week. */
  days: number;
}

/**
 * The window a new plan should cover.
 *
 * Replanning a week that has already started must cover **today to the end of that week**,
 * not the following Monday. Always jumping to next Monday leaves a hole: rebuilding on a
 * Wednesday would delete the current plan and schedule from the following week, so the
 * remaining days of the week being fixed end up with nothing in them.
 *
 * Days already past are simply not planned. They are gone, and a plan that prescribes
 * Monday on a Wednesday is worse than no plan at all.
 */
/**
 * What span a generated plan should cover.
 *
 * `intent` is the whole of it, and conflating the two is what broke the check-in. They are
 * different questions:
 *
 * - **rebuild** — "this week's plan is wrong, build it again". Keeps the current week's
 *   end and starts from today, so rebuilding on a Wednesday does not delete the current
 *   week and schedule from the next one, leaving the remaining days empty.
 * - **checkin** — "the week is over, give me the next one". Always the next full calendar
 *   week, regardless of what the current plan says.
 *
 * Measured against the real failure: on Sunday 6 Dec with an active plan running 3–6 Dec,
 * the rebuild window is `{ start: 12-06, end: 12-06, days: 1 }`. Correct for a rebuild —
 * one day was all that remained — and completely wrong for a check-in, which would have
 * produced a one-day week instead of 7–13 Dec.
 */
export function planWindow(
  timezone: string,
  existing: { startsOn: string; endsOn: string } | null,
  now = new Date(),
  intent: "rebuild" | "checkin" = "rebuild",
): PlanWindow {
  const today = todayInTimezone(timezone, now);

  // Mid-week replan: keep the week's end, start from today.
  if (intent === "rebuild" && existing && existing.startsOn <= today && today <= existing.endsOn) {
    return {
      start: today,
      end: existing.endsOn,
      partial: today > existing.startsOn,
      days: daysBetweenDates(today, existing.endsOn) + 1,
    };
  }

  const start = nextWeekStart(timezone, now);
  return { start, end: addDays(start, 6), partial: false, days: 7 };
}

function daysBetweenDates(from: string, to: string): number {
  return Math.round(
    (new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime()) /
      86_400_000,
  );
}

export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function asMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    p,
    new Promise<never>((_, reject) =>
      setTimeout(
        () => reject(new Error(`Generation took longer than ${Math.round(ms / 60000)} minutes.`)),
        ms,
      ),
    ),
  ]);
}

/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Maps `plan_exercise_changes` rows into the overlay's input shape.
 *
 * Exported because commitPlan needs exactly the same translation, and two copies of it is
 * how display and commit drift apart.
 *
 * The embeds are named: plan_exercise_changes has two foreign keys to exercises, so a bare
 * `exercises(...)` is rejected with PGRST201 — the same mistake that made in-session swaps
 * appear to do nothing.
 */
export function toPlanChanges(rows: ReadonlyArray<any>): PlanChange[] {
  return rows.flatMap((r) => {
    const name = r.exercises?.name as string | undefined;
    // A row whose exercise has been deleted from the library cannot be applied, and
    // guessing would put a nameless entry in a plan.
    if (!name) return [];
    return [
      {
        sessionDate: r.session_date as string,
        exerciseName: name,
        change: r.change as "added" | "removed",
        replacesName: (r.replaces?.name as string | undefined) ?? null,
        targetWeight: r.target_weight === null ? null : Number(r.target_weight),
        targetReps: r.target_reps ?? null,
        restSec: r.rest_sec ?? null,
        sets: r.sets ?? null,
        coachingNote: r.coaching_note ?? null,
        sortOrder: r.sort_order ?? null,
      },
    ];
  });
}
/* eslint-enable @typescript-eslint/no-explicit-any */
