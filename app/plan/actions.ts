"use server";

import { getUser, createClient } from "@/lib/supabase/server";
import {
  getGenerationStatus,
  serviceClient,
  startGeneration,
  toPlanChanges,
  type GenerationStatus,
} from "@/lib/coach/run-generation";
import { applyPlanOverlay, type PlanSession } from "@/lib/coach/plan-overlay";
import { decidePlanRequest, type PlanIntent } from "@/lib/coach/plan-request";
import type { ExerciseOption } from "@/app/session/[date]/actions";

/**
 * Server Actions for the plan screen.
 *
 * Every one re-checks authentication. Server Functions are reachable by direct POST, not
 * only through the UI, so the check is not optional — and these actions spend money.
 */

export interface ActionResult {
  ok: boolean;
  error?: string;
}

/**
 * Kicks off generation and returns immediately.
 *
 * The work is deliberately not awaited: it continues after this returns, writing its
 * result to `week_plans` where the client discovers it by polling. Awaiting it would
 * reintroduce the 70-second request this design exists to avoid.
 */
export type { PlanIntent };

/** A day as the check-in form submits it. */
export interface WeekDayInput {
  dow: number;
  canTrain: boolean;
  durationMin: number | null;
  /**
   * PT, a sport, cardio — whatever else is happening that day.
   *
   * Collected per day rather than described in the notes box, because the notes box is
   * prose and prose was lost on the first regenerate that overwrote it. A PT day is the
   * single input the stored leg-press rule has always needed.
   */
  activities?: Array<{ kind: string; name?: string; minutes?: number | null }>;
}

/**
 * Why there are two intents.
 *
 * These were one path, and conflating them is what broke the check-in. A **rebuild**
 * replaces the plan for the week you are in, and must refuse once there is logged work to
 * throw away. A **check-in** ends the week you are in and asks for the next one, and must
 * never be blocked by logged work — logged work is the normal state of a week that is
 * finishing.
 *
 * Proven on live data: on Sunday 6 Dec, with 15 sets logged against the active 3–6 Dec
 * plan, the single path refused outright. The check-in was unreachable on precisely the
 * day it was due.
 */
export async function requestPlan(
  notes: string,
  days?: WeekDayInput[],
  intent: PlanIntent = "checkin",
): Promise<ActionResult> {
  const user = await getUser();
  if (!user) return { ok: false, error: "You are not signed in." };

  const supabase = await createClient();
  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("timezone, onboarded_at")
    .eq("id", user.id)
    .maybeSingle();

  if (profileError) return { ok: false, error: profileError.message };
  if (!profile?.onboarded_at) {
    return { ok: false, error: "Finish setting up your profile first." };
  }

  const db = serviceClient();

  // A committed week cannot be regenerated on a whim — that would make the plan a slot
  // machine, rerolled until Thursday is not leg day, at a real cost per spin.
  //
  // But a week nobody has trained yet has nothing to protect, and refusing to rebuild it
  // traps the user with a plan built from data they have since corrected. So the rule is
  // about protecting *logged work*, not about the plan being untouchable.
  const { data: active, error: activeError } = await db
    .from("week_plans")
    .select("id, week_number, starts_on, ends_on")
    .eq("user_id", user.id)
    .eq("status", "active")
    .maybeSingle();

  if (activeError) return { ok: false, error: activeError.message };

  // Every judgement in one tested place. This block used to make four decisions inline —
  // refuse or not, discard or not, which window, which week number — and two of them were
  // wrong together on live data with nothing able to catch it.
  // Anything already waiting — a draft to review, or a generation in flight. Read as its
  // own query rather than inferred from `active`, because neither state is active.
  const { data: waiting, error: waitingError } = await db
    .from("week_plans")
    .select("week_number, status")
    .eq("user_id", user.id)
    .in("status", ["draft", "generating"])
    .order("week_number", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (waitingError) return { ok: false, error: waitingError.message };

  const decision = decidePlanRequest({
    intent,
    pending: waiting
      ? {
          weekNumber: waiting.week_number as number,
          status: waiting.status as "draft" | "generating",
        }
      : null,
    active: active
      ? { weekNumber: active.week_number, startsOn: active.starts_on, endsOn: active.ends_on }
      : null,
    loggedSets:
      active && intent === "rebuild" ? await loggedSetsForPlan(db, user.id, active.id) : 0,
    highestWeekNumber: await highestWeekNumber(db, user.id),
    timezone: profile.timezone ?? "UTC",
  });

  if (decision.kind === "refuse") return { ok: false, error: decision.reason };

  if (active && decision.outgoing === "close") {
    const { error: closeError } = await db
      .from("week_plans")
      .update({ status: "completed" })
      .eq("id", active.id)
      .eq("user_id", user.id);
    if (closeError) {
      return {
        ok: false,
        error: `Could not close week ${active.week_number}: ${closeError.message}`,
      };
    }
  }

  if (active && decision.outgoing === "discard") {
    const discardError = await discardPlanRows(db, user.id, active.id);
    if (discardError) return { ok: false, error: discardError };
  }

  const window = decision.window;
  const weekNumber = decision.weekNumber;

  // Record the check-in before generating, so what was asked for survives independently
  // of what the model produced. This writes to `checkins` and nothing else — in
  // particular it must never touch `day_preferences`, because a week where the user is
  // travelling is not a change to how they usually train. The override is keyed by week
  // number, so it expires rather than needing to be undone.
  /*
   * Record the check-in, merging rather than replacing.
   *
   * This destroyed a real check-in. The client held `notes` in `useState("")` and `days`
   * from the standing preference, neither seeded from storage — so a regenerate after a
   * page load sent an empty note and the default week, and this upsert overwrote what the
   * user had actually typed. The visible result was a plan that ignored PT on Tuesday,
   * put a session on a travel day, and used the wrong day lengths, which read as the model
   * being stupid rather than as data loss.
   *
   * The client is fixed to seed from storage. This merge is the backstop, because the
   * failure mode is silent and the cost of being wrong is the user's own words.
   */
  const { data: existing, error: existingError } = await db
    .from("checkins")
    .select("notes, user_constraints")
    .eq("user_id", user.id)
    .eq("week_number", weekNumber)
    .maybeSingle();
  if (existingError) return { ok: false, error: existingError.message };

  const KINDS = ["pt", "sport", "cardio", "walk", "other"];
  const cleanDays = (days ?? [])
    .filter((d) => Number.isInteger(d.dow) && d.dow >= 1 && d.dow <= 7)
    .map((d) => ({
      dow: d.dow,
      canTrain: d.canTrain === true,
      durationMin:
        typeof d.durationMin === "number" && d.durationMin >= 5 && d.durationMin <= 300
          ? Math.round(d.durationMin)
          : null,
      activities: (d.activities ?? [])
        .filter((a) => typeof a?.kind === "string" && KINDS.includes(a.kind))
        .map((a) => ({
          kind: a.kind,
          name: typeof a.name === "string" && a.name.trim() ? a.name.trim() : a.kind,
          minutes:
            typeof a.minutes === "number" && a.minutes >= 5 && a.minutes <= 600
              ? Math.round(a.minutes)
              : null,
        })),
    }));

  const trimmedNotes = notes.trim();
  const storedNotes = ((existing?.notes ?? "") as string).trim();
  const storedDays = (existing?.user_constraints as { days?: unknown } | null)?.days;

  // Keep what is already there when the caller supplies nothing. An empty submission is
  // far more likely to be state that was never loaded than a deliberate erasure.
  const nextNotes = trimmedNotes || storedNotes || null;
  const nextDays = cleanDays.length
    ? cleanDays
    : Array.isArray(storedDays)
      ? storedDays
      : [];

  if (nextNotes !== null || nextDays.length > 0) {
    const { error: checkinError } = await db.from("checkins").upsert(
      {
        user_id: user.id,
        week_number: weekNumber,
        user_constraints: { days: nextDays },
        notes: nextNotes,
      },
      { onConflict: "user_id,week_number" },
    );

    // Thrown back rather than ignored: generating anyway would use the standing
    // preferences and produce a plan for the wrong week shape.
    if (checkinError) {
      return { ok: false, error: `Could not save this week's days: ${checkinError.message}` };
    }
  }

  const { result, work } = await startGeneration({
    userId: user.id,
    weekNumber,
    weekStart: window.start,
    weekEnd: window.end,
    notes: notes.trim() ? notes.trim() : null,
  });

  if (!result.ok) return { ok: false, error: result.error };

  // Not awaited on purpose. Attach a catch so a rejection cannot surface as an unhandled
  // rejection; runGeneration already records its own failures to the row.
  void work.catch(() => {});

  return { ok: true };
}

/** Polled by the client while a generation is in flight. */
export async function planStatus(): Promise<GenerationStatus | null> {
  const user = await getUser();
  if (!user) return null;
  return getGenerationStatus(serviceClient(), user.id);
}

/**
 * Commits a reviewed plan: expands `raw_plan` into the rows the rest of the app reads.
 *
 * `week_plans.raw_plan` is the audit trail of what the model said; `planned_sessions` and
 * `planned_exercises` are what the session logger and progression actually use. Keeping
 * both means a plan that looks wrong can always be traced back to its source.
 */
export async function commitPlan(weekPlanId: string): Promise<ActionResult> {
  const user = await getUser();
  if (!user) return { ok: false, error: "You are not signed in." };

  const db = serviceClient();

  // Scoped by user_id as well as id: the id comes from the client, so ownership has to be
  // proven here rather than assumed.
  const { data: plan, error: loadError } = await db
    .from("week_plans")
    .select("id, status, week_number, starts_on, raw_plan")
    .eq("id", weekPlanId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (loadError) return { ok: false, error: loadError.message };
  if (!plan) return { ok: false, error: "That plan does not exist." };
  if (plan.status !== "draft") {
    return { ok: false, error: `This plan is ${plan.status}, so it cannot be committed.` };
  }

  const raw = plan.raw_plan as {
    sessions: Array<{
      dow: string;
      date: string;
      session_name: string;
      time_budget_min: number;
      warmup_min: number;
      warmup_note: string;
      headline: string;
      exercises: Array<{
        name: string;
        sets: number;
        target_weight: number | null;
        unit?: string;
        target_reps: string;
        rest_sec: number;
        superset_group: string | null;
        tag: string | null;
        coaching_note: string;
      }>;
    }>;
  } | null;

  if (!raw?.sessions?.length) {
    return { ok: false, error: "That plan has no sessions to commit." };
  }

  /*
   * The user's amendments, folded in with the SAME overlay the screen uses.
   *
   * This is the whole reason applyPlanOverlay is a shared pure function. If display and
   * commit each computed the amended plan their own way, they would eventually disagree,
   * and the failure mode is the worst kind: the user approves one week and the app commits
   * a different one.
   */
  const { data: edits, error: editError } = await db
    .from("plan_exercise_changes")
    .select(
      "session_date, change, sort_order, target_weight, target_reps, rest_sec, sets, " +
        "coaching_note, " +
        "exercises!plan_exercise_changes_exercise_id_fkey(name), " +
        "replaces:exercises!plan_exercise_changes_replaces_exercise_id_fkey(name)",
    )
    .eq("week_plan_id", plan.id)
    .eq("user_id", user.id);
  if (editError) return { ok: false, error: editError.message };

  const sessions = edits?.length
    ? applyPlanOverlay(raw.sessions as unknown as PlanSession[], toPlanChanges(edits))
    : (raw.sessions as unknown as PlanSession[]);

  // Exercise names in the plan are database keys. Resolve them all up front so a single
  // unknown name fails before anything is written, rather than committing half a week.
  const { data: library, error: libError } = await db
    .from("exercises")
    .select("id, name, unit")
    .eq("user_id", user.id);
  if (libError) return { ok: false, error: libError.message };

  const byName = new Map((library ?? []).map((e) => [e.name, e]));
  const unknown = sessions
    .flatMap((s) => s.exercises.map((e) => e.name))
    .filter((n) => !byName.has(n));
  if (unknown.length) {
    return {
      ok: false,
      error: `The plan names exercises that are not in your library: ${[...new Set(unknown)].join(", ")}.`,
    };
  }

  for (const [i, session] of sessions.entries()) {
    const { data: created, error: sessionError } = await db
      .from("planned_sessions")
      .insert({
        user_id: user.id,
        week_plan_id: plan.id,
        date: session.date,
        dow: session.dow,
        session_name: session.session_name,
        time_budget_min: session.time_budget_min,
        warmup_min: session.warmup_min,
        warmup_note: session.warmup_note,
        headline: session.headline,
        sort_order: i,
      })
      .select("id")
      .single();

    if (sessionError) return { ok: false, error: sessionError.message };

    const { error: exError } = await db.from("planned_exercises").insert(
      session.exercises.map((ex, j) => ({
        user_id: user.id,
        planned_session_id: created.id,
        exercise_id: byName.get(ex.name)!.id,
        sort_order: j,
        sets: ex.sets,
        target_weight: ex.target_weight,
        unit: byName.get(ex.name)!.unit,
        target_reps: ex.target_reps,
        rest_sec: ex.rest_sec,
        superset_group: ex.superset_group,
        tag: ex.tag,
        coaching_note: ex.coaching_note,
      })),
    );

    if (exError) return { ok: false, error: exError.message };
  }

  const { error: activateError } = await db
    .from("week_plans")
    .update({ status: "active" })
    .eq("id", plan.id);

  if (activateError) return { ok: false, error: activateError.message };

  return { ok: true };
}

/**
 * Throws away a draft so the user can generate a different one.
 *
 * Only ever a draft: a committed week is locked. Deleted rather than marked superseded —
 * an unreviewed draft carries no history worth keeping, unlike a week that was trained.
 */
export async function discardDraft(weekPlanId: string): Promise<ActionResult> {
  const user = await getUser();
  if (!user) return { ok: false, error: "You are not signed in." };

  const db = serviceClient();
  const { error } = await db
    .from("week_plans")
    .delete()
    .eq("id", weekPlanId)
    .eq("user_id", user.id)
    .in("status", ["draft", "failed"]);

  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

/** Week numbers continue from the user's history rather than restarting at 1. */
/**
 * The highest week number on record.
 *
 * Returns the highest, not the next: `decidePlanRequest` adds the one, and having both
 * increment would skip a week number on every check-in.
 */
async function highestWeekNumber(
  db: ReturnType<typeof serviceClient>,
  userId: string,
): Promise<number> {
  const { data } = await db
    .from("week_plans")
    .select("week_number")
    .eq("user_id", userId)
    .order("week_number", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (data?.week_number) return data.week_number;

  // No plans yet: continue from the imported history rather than calling it week 1.
  const { data: sessions } = await db
    .from("sessions")
    .select("date")
    .eq("user_id", userId)
    .order("date", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (!sessions?.date) return 0;
  const first = new Date(`${sessions.date}T00:00:00Z`).getTime();
  const weeks = Math.floor((Date.now() - first) / (7 * 86_400_000));
  return Math.max(0, weeks);
}

/** How many sets have been logged against sessions belonging to a plan. */
async function loggedSetsForPlan(
  db: ReturnType<typeof serviceClient>,
  userId: string,
  weekPlanId: string,
): Promise<number> {
  const { data: planned } = await db
    .from("planned_sessions")
    .select("id")
    .eq("week_plan_id", weekPlanId);

  const ids = (planned ?? []).map((p) => p.id);
  if (!ids.length) return 0;

  const { data: sessions } = await db
    .from("sessions")
    .select("id")
    .eq("user_id", userId)
    .in("planned_session_id", ids);

  const sessionIds = (sessions ?? []).map((s) => s.id);
  if (!sessionIds.length) return 0;

  const { count } = await db
    .from("set_logs")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .in("session_id", sessionIds);

  return count ?? 0;
}

/**
 * Removes a plan and everything generated from it.
 *
 * planned_sessions and planned_exercises cascade from week_plans, so deleting the plan is
 * enough — but it is done explicitly rather than relying on a cascade staying in place.
 */
async function discardPlanRows(
  db: ReturnType<typeof serviceClient>,
  userId: string,
  weekPlanId: string,
): Promise<string | null> {
  const { error } = await db
    .from("week_plans")
    .delete()
    .eq("id", weekPlanId)
    .eq("user_id", userId);
  return error ? error.message : null;
}

export interface RebuildInfo {
  canRebuild: boolean;
  loggedSets: number;
  /** True when the profile changed after the plan was built — the plan is stale. */
  profileChangedSince: boolean;
}

/** Whether the active week can be rebuilt, and whether it is worth suggesting. */
export async function rebuildInfo(): Promise<RebuildInfo | null> {
  const user = await getUser();
  if (!user) return null;

  const db = serviceClient();
  const { data: active } = await db
    .from("week_plans")
    .select("id, created_at")
    .eq("user_id", user.id)
    .eq("status", "active")
    .maybeSingle();

  if (!active) return null;

  const { data: profile } = await db
    .from("profiles")
    .select("updated_at")
    .eq("id", user.id)
    .maybeSingle();

  const logged = await loggedSetsForPlan(db, user.id, active.id);

  return {
    canRebuild: logged === 0,
    loggedSets: logged,
    profileChangedSince: Boolean(
      profile?.updated_at && new Date(profile.updated_at) > new Date(active.created_at),
    ),
  };
}

/* ------------------------------------------------------------------ *
 * Editing a draft plan during review
 *
 * Draft only, enforced in the database functions. A committed plan has
 * planned_exercises rows the logger and progression read directly, and in-session swap
 * already handles changing one's mind after the week starts — a second overlay over those
 * rows would be two sources of truth for the same question.
 * ------------------------------------------------------------------ */

export async function addPlanExercise(args: {
  weekPlanId: string;
  sessionDate: string;
  option: ExerciseOption;
  sets: number;
}): Promise<ActionResult> {
  return callPlanRpc("add_plan_exercise", {
    p_week_plan_id: args.weekPlanId,
    p_session_date: args.sessionDate,
    p_exercise_id: args.option.exerciseId,
    p_target_weight: args.option.suggestedWeight,
    p_target_reps: args.option.suggestedReps,
    p_rest_sec: restFor(args.option.movementType),
    p_coaching_note: args.option.note || null,
    p_sets: args.sets,
    p_replaces: null,
    p_sort_order: null,
  });
}

export async function removePlanExercise(args: {
  weekPlanId: string;
  sessionDate: string;
  exerciseId: string;
}): Promise<ActionResult> {
  return callPlanRpc("remove_plan_exercise", {
    p_week_plan_id: args.weekPlanId,
    p_session_date: args.sessionDate,
    p_exercise_id: args.exerciseId,
  });
}

export async function swapPlanExercise(args: {
  weekPlanId: string;
  sessionDate: string;
  outExerciseId: string;
  option: ExerciseOption;
  sets: number;
  restSec: number;
}): Promise<ActionResult> {
  return callPlanRpc("swap_plan_exercise", {
    p_week_plan_id: args.weekPlanId,
    p_session_date: args.sessionDate,
    p_out: args.outExerciseId,
    p_in: args.option.exerciseId,
    p_target_weight: args.option.suggestedWeight,
    p_target_reps: args.option.suggestedReps,
    // The slot's rest is inherited: where a lift sits in the session decides how long the
    // rest should be more than which lift it is.
    p_rest_sec: args.restSec,
    p_coaching_note: args.option.note || null,
    p_sets: args.sets,
    p_sort_order: null,
  });
}

/** Rest for an exercise the plan never prescribed, by how systemic it is. */
function restFor(movementType: string): number {
  if (movementType === "compound") return 105;
  if (movementType === "core") return 45;
  return 60;
}

async function callPlanRpc(
  fn: string,
  args: Record<string, unknown>,
): Promise<ActionResult> {
  const user = await getUser();
  if (!user) return { ok: false, error: "You are not signed in." };

  // The user's own client, so the functions' auth.uid() checks apply.
  const supabase = await createClient();
  const { error } = await supabase.rpc(fn, args);
  if (!error) return { ok: true };

  if (/can no longer be edited/i.test(error.message)) {
    return { ok: false, error: "This plan is already committed, so it cannot be edited here." };
  }
  if (/swap an exercise for itself/i.test(error.message)) {
    return { ok: false, error: "That is already the exercise in this slot." };
  }
  return { ok: false, error: error.message };
}
