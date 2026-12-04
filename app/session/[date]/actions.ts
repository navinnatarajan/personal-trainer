"use server";

import { assembleCoachContext } from "@/lib/coach/assemble";
import { createClient, getUser } from "@/lib/supabase/server";

/**
 * Session logging actions.
 *
 * Each one calls a database function rather than writing rows directly, so every
 * timestamp comes from Postgres. The client never supplies a time — a phone with a wrong
 * clock must not be able to corrupt a duration, and the duration is the point.
 *
 * The user's own session client is used, not the service role: these functions read
 * auth.uid() to enforce ownership, so they need the caller's identity.
 */

export interface Result {
  ok: boolean;
  error?: string;
  sessionId?: string;
}

export async function startSession(plannedSessionId: string): Promise<Result> {
  const user = await getUser();
  if (!user) return { ok: false, error: "You are not signed in." };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("start_session", {
    p_planned_session_id: plannedSessionId,
  });

  if (error) return { ok: false, error: friendly(error.message) };
  return { ok: true, sessionId: data as string };
}

export async function pauseSession(sessionId: string): Promise<Result> {
  return callVoid("pause_session", { p_session_id: sessionId });
}

export async function resumeSession(sessionId: string): Promise<Result> {
  return callVoid("resume_session", { p_session_id: sessionId });
}

export async function finishSession(sessionId: string): Promise<Result> {
  return callVoid("finish_session", { p_session_id: sessionId });
}

export async function logSet(args: {
  sessionId: string;
  exerciseId: string;
  setNumber: number;
  weightLbs: number;
  reps: number;
  rir?: number | null;
}): Promise<Result> {
  return callVoid("log_set", {
    p_session_id: args.sessionId,
    p_exercise_id: args.exerciseId,
    p_set_number: args.setNumber,
    p_weight: args.weightLbs,
    p_reps: args.reps,
    p_rir: args.rir ?? null,
  });
}

export async function unlogSet(args: {
  sessionId: string;
  exerciseId: string;
  setNumber: number;
}): Promise<Result> {
  return callVoid("unlog_set", {
    p_session_id: args.sessionId,
    p_exercise_id: args.exerciseId,
    p_set_number: args.setNumber,
  });
}

/** Reads the live clock from the database rather than trusting the browser's. */
export async function sessionClock(sessionId: string): Promise<{
  status: string;
  activeMs: number | null;
  startedAt: string | null;
} | null> {
  const user = await getUser();
  if (!user) return null;

  const supabase = await createClient();
  const { data } = await supabase
    .from("sessions")
    .select("status, active_ms, started_at, paused_ms, paused_at")
    .eq("id", sessionId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (!data) return null;

  // active_ms is null until the session ends, so a running clock is computed here from
  // the stored start and banked pauses — still database-sourced values, just not yet
  // collapsed into a single column.
  const started = data.started_at ? new Date(data.started_at).getTime() : null;
  const openPause = data.paused_at ? Date.now() - new Date(data.paused_at).getTime() : 0;
  const running =
    started === null
      ? null
      : Math.max(0, Date.now() - started - Number(data.paused_ms ?? 0) - openPause);

  return {
    status: data.status,
    activeMs: data.active_ms !== null ? Number(data.active_ms) : running,
    startedAt: data.started_at,
  };
}

async function callVoid(
  fn: string,
  args: Record<string, unknown>,
): Promise<Result> {
  const user = await getUser();
  if (!user) return { ok: false, error: "You are not signed in." };

  const supabase = await createClient();
  const { error } = await supabase.rpc(fn, args);
  if (error) return { ok: false, error: friendly(error.message) };
  return { ok: true };
}

/** Database exceptions are terse by design; this makes them readable at the rack. */
function friendly(message: string): string {
  if (/not running|not paused/i.test(message)) {
    return "That session is not running any more. Reload the page.";
  }
  if (/logged set/i.test(message)) {
    return message.replace(/^.*?has/, "That exercise has");
  }
  if (/swap an exercise for itself/i.test(message)) {
    return "That is already the exercise in this slot.";
  }
  if (/not signed in/i.test(message)) return "You are not signed in.";
  if (/does not exist/i.test(message)) return "That session could not be found.";
  return message;
}

/* ------------------------------------------------------------------ *
 * In-session exercise changes
 *
 * Adding and swapping exercises mid-session. The numbers offered for a newly chosen
 * exercise come from lib/progression.ts via the coach context — the same computation the
 * week planner uses — so the logger can never suggest a weight the planner would
 * disagree with. A second implementation here would drift within a week.
 * ------------------------------------------------------------------ */

export interface ExerciseOption {
  exerciseId: string;
  name: string;
  muscleGroup: string;
  unit: string;
  movementType: string;
  /** What progression says to use. Null when there is nothing to go on. */
  suggestedWeight: number | null;
  suggestedReps: string;
  /** progression.ts's own justification, shown so the number is not a bare assertion. */
  note: string;
  hasHistory: boolean;
}

/**
 * The exercise library with progression's suggestion for each one.
 *
 * Read with the user's own client so row-level security scopes it; the coach context is
 * assembled rather than reimplemented, which costs a handful of queries once when the
 * picker opens and buys exact agreement with the planner.
 */
export async function exerciseOptions(): Promise<ExerciseOption[]> {
  const user = await getUser();
  if (!user) return [];

  const supabase = await createClient();

  const [{ data: exercises }, ctx] = await Promise.all([
    supabase
      .from("exercises")
      .select("id, name, muscle_group, unit, movement_type, preference")
      .order("name"),
    assembleCoachContext(supabase, { userId: user.id, currentWeek: 1 }),
  ]);

  const byId = new Map(ctx.progression.map((p) => [p.exerciseId, p]));

  return (exercises ?? [])
    // Excluded exercises are excluded for a reason the user gave; the picker is not a
    // back door around their own preference.
    .filter((e) => e.preference !== "excluded")
    .map((e) => {
      const p = byId.get(e.id);
      const established = p !== undefined && p.action !== "establish_baseline";
      return {
        exerciseId: e.id,
        name: e.name,
        muscleGroup: e.muscle_group ?? "Other",
        unit: e.unit ?? "lb",
        movementType: e.movement_type ?? "accessory",
        // A bodyweight movement has no weight to suggest, and nextWeight of 0 on an
        // unestablished lift means "no baseline" rather than "zero pounds".
        suggestedWeight:
          e.unit === "BW" || p === undefined || p.nextWeight <= 0 ? null : p.nextWeight,
        suggestedReps: p?.nextTargetReps ?? "8",
        note: p?.reason ?? "",
        hasHistory: established,
      };
    });
}

export async function addSessionExercise(args: {
  sessionId: string;
  option: ExerciseOption;
  sets: number;
  sortOrder?: number | null;
}): Promise<Result> {
  return callVoid("add_session_exercise", {
    p_session_id: args.sessionId,
    p_exercise_id: args.option.exerciseId,
    p_target_weight: args.option.suggestedWeight,
    p_target_reps: args.option.suggestedReps,
    p_rest_sec: restFor(args.option.movementType),
    p_coaching_note: args.option.note || null,
    p_sets: args.sets,
    p_replaces: null,
    p_sort_order: args.sortOrder ?? null,
  });
}

export async function removeSessionExercise(args: {
  sessionId: string;
  exerciseId: string;
}): Promise<Result> {
  return callVoid("remove_session_exercise", {
    p_session_id: args.sessionId,
    p_exercise_id: args.exerciseId,
  });
}

export async function swapSessionExercise(args: {
  sessionId: string;
  outExerciseId: string;
  option: ExerciseOption;
  sets: number;
  restSec: number;
  sortOrder: number | null;
}): Promise<Result> {
  return callVoid("swap_session_exercise", {
    p_session_id: args.sessionId,
    p_out: args.outExerciseId,
    p_in: args.option.exerciseId,
    p_target_weight: args.option.suggestedWeight,
    p_target_reps: args.option.suggestedReps,
    // A swap-in inherits the rest it replaced: the slot's place in the session decides
    // how long the rest should be more than the exercise does.
    p_rest_sec: args.restSec,
    p_coaching_note: args.option.note || null,
    p_sets: args.sets,
    p_sort_order: args.sortOrder,
  });
}

/** Rest for an exercise the plan never prescribed, by how systemic it is. */
function restFor(movementType: string): number {
  if (movementType === "compound") return 105;
  if (movementType === "core") return 45;
  return 60;
}

/**
 * Moves an exercise to the front of the session's display order.
 *
 * The prescription's own sort_order is never touched: it is the coach's intent and the
 * baseline the learning loop compares against. This writes an override instead.
 */
export async function setSessionExerciseOrder(args: {
  sessionId: string;
  exerciseId: string;
  sortOrder: number;
}): Promise<Result> {
  return callVoid("set_session_exercise_order", {
    p_session_id: args.sessionId,
    p_exercise_id: args.exerciseId,
    p_sort_order: args.sortOrder,
  });
}

/**
 * Marks whether a session reflects the user's current capacity.
 *
 * A plain update rather than an RPC: there is no timestamp to protect here, which is the
 * reason the lifecycle functions exist. Row-level security scopes the write, and the
 * user_id filter is belt and braces on top of it.
 */
export async function setSessionRepresentative(args: {
  sessionId: string;
  representative: boolean;
}): Promise<Result> {
  const user = await getUser();
  if (!user) return { ok: false, error: "You are not signed in." };

  const supabase = await createClient();
  const { error } = await supabase
    .from("sessions")
    .update({ representative: args.representative })
    .eq("id", args.sessionId)
    .eq("user_id", user.id);

  if (error) return { ok: false, error: friendly(error.message) };
  return { ok: true };
}
