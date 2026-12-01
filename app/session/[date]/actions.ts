"use server";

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
  if (/not signed in/i.test(message)) return "You are not signed in.";
  if (/does not exist/i.test(message)) return "That session could not be found.";
  return message;
}
