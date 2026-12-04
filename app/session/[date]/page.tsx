import { redirect } from "next/navigation";

import { createClient, getUser } from "@/lib/supabase/server";
import { SessionLogger, type LoggerExercise } from "./session-logger";

/**
 * The screen used standing at the rack.
 *
 * Loads the prescription for one date plus anything already logged against it, so
 * reopening mid-session resumes exactly where it left off rather than starting over.
 */
export default async function SessionPage({ params }: PageProps<"/session/[date]">) {
  const { date } = await params;
  const user = await getUser();
  if (!user) redirect("/login");

  const supabase = await createClient();

  // Typed explicitly: the nested select defeats Supabase's inference, which then widens
  // the row to an error shape and loses every column.
  const { data: plannedRow, error } = await supabase
    .from("planned_sessions")
    .select(
      "id, date, dow, session_name, time_budget_min, warmup_min, warmup_note, headline, " +
        "planned_exercises(id, sort_order, sets, target_weight, target_reps, rest_sec, superset_group, tag, coaching_note, exercise_id, exercises(name, unit))",
    )
    .eq("user_id", user.id)
    .eq("date", date)
    .maybeSingle();

  if (error) {
    throw new Error(`Could not load that session: ${error.message}. Reload and try again.`);
  }

  /* eslint-disable @typescript-eslint/no-explicit-any */
  const planned = plannedRow as any;
  /* eslint-enable @typescript-eslint/no-explicit-any */

  if (!planned) {
    return (
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col px-5 pb-10 pt-10">
        <span className="font-mono text-[11px] font-bold uppercase tracking-[0.16em] text-steel">
          {date}
        </span>
        <h1 className="mt-3 font-display text-[28px] font-semibold uppercase leading-[1.05] tracking-[-0.03em] text-bone">
          Nothing planned
        </h1>
        <p className="mt-3 text-[14px] leading-relaxed text-muted">
          There is no session for this date. Check your week on the Plan tab.
        </p>
      </main>
    );
  }

  // An in-flight or completed session for this prescription, if one exists.
  const { data: live } = await supabase
    .from("sessions")
    .select("id, status, started_at, paused_ms, paused_at, active_ms, representative")
    .eq("user_id", user.id)
    .eq("planned_session_id", planned.id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const { data: logged, error: loggedError } = live
    ? await supabase
        .from("set_logs")
        .select("exercise_id, set_number, weight_lbs, reps")
        .eq("session_id", live.id)
    : { data: [], error: null };
  // Losing logged sets silently would show ticked work as undone, which is the one thing
  // this screen must never do.
  if (loggedError) {
    throw new Error(
      `Could not load your logged sets: ${loggedError.message}. Reload and try again.`,
    );
  }

  // Per-session display order overrides, from "do this next".
  const { data: orderRows, error: orderError } = live
    ? await supabase
        .from("session_exercise_order")
        .select("exercise_id, sort_order")
        .eq("session_id", live.id)
    : { data: [], error: null };
  if (orderError) {
    throw new Error(
      `Could not load this session's exercise order: ${orderError.message}. Reload and try again.`,
    );
  }

  // Exercises added to or removed from this session after it started. The prescription is
  // immutable; what was actually trained is the prescription plus these.
  // The embed is named explicitly, and it has to be.
  //
  // session_exercise_changes has TWO foreign keys to exercises — exercise_id and
  // replaces_exercise_id — so a bare `exercises(...)` is ambiguous and PostgREST rejects
  // the whole query with PGRST201. The first version did exactly that and discarded the
  // error, so `changes` came back null, every swap and addition rendered as nothing, and
  // a real session got logged into the slots the user thought he had replaced.
  const { data: changes, error: changesError } = live
    ? await supabase
        .from("session_exercise_changes")
        .select(
          "exercise_id, change, replaces_exercise_id, target_weight, target_reps, " +
            "rest_sec, coaching_note, sets, sort_order, " +
            "exercises!session_exercise_changes_exercise_id_fkey(name, unit)",
        )
        .eq("session_id", live.id)
    : { data: [], error: null };

  // Thrown rather than ignored. Silently losing these means the screen shows the
  // prescription as though nothing had been changed, which is worse than an error: the
  // user logs against exercises they already swapped away.
  if (changesError) {
    throw new Error(
      `Could not load this session's exercise changes: ${changesError.message}. Reload and try again.`,
    );
  }

  /* eslint-disable @typescript-eslint/no-explicit-any */
  const rows = (planned.planned_exercises ?? []) as any[];
  const changeRows = (changes ?? []) as any[];

  const removed = new Set(
    changeRows.filter((c) => c.change === "removed").map((c) => c.exercise_id as string),
  );

  const fromPlan: LoggerExercise[] = rows
    .filter((e) => !removed.has(e.exercise_id))
    .map((e) => ({
      plannedId: e.id,
      exerciseId: e.exercise_id,
      name: e.exercises?.name ?? "Unknown exercise",
      unit: e.exercises?.unit ?? "lb",
      sets: e.sets,
      targetWeight: e.target_weight === null ? null : Number(e.target_weight),
      targetReps: e.target_reps,
      restSec: e.rest_sec ?? 75,
      supersetGroup: e.superset_group ?? null,
      tag: e.tag ?? null,
      coachingNote: e.coaching_note ?? "",
      sortOrder: e.sort_order ?? 0,
      addedInSession: false,
    }));

  // An added exercise sorts to the position it was given — a swap-in inherits the slot it
  // replaced — and falls to the end when it was a plain addition.
  const lastPlanned = rows.reduce((m, e) => Math.max(m, e.sort_order ?? 0), 0);
  const fromChanges: LoggerExercise[] = changeRows
    .filter((c) => c.change === "added")
    .map((c, i) => ({
      plannedId: null,
      exerciseId: c.exercise_id,
      name: c.exercises?.name ?? "Unknown exercise",
      unit: c.exercises?.unit ?? "lb",
      sets: c.sets ?? 3,
      targetWeight: c.target_weight === null ? null : Number(c.target_weight),
      targetReps: c.target_reps ?? "8",
      restSec: c.rest_sec ?? 60,
      supersetGroup: null,
      tag: null,
      coachingNote: c.coaching_note ?? "",
      sortOrder: c.sort_order ?? lastPlanned + 1 + i,
      addedInSession: true,
    }));

  // An override wins over the prescribed position for display only; planned_exercises is
  // never rewritten, so the prescription stays comparable against what was done.
  const override = new Map(
    ((orderRows ?? []) as any[]).map((o) => [o.exercise_id as string, o.sort_order as number]),
  );
  const exercises: LoggerExercise[] = [...fromPlan, ...fromChanges]
    .map((e) => ({ ...e, sortOrder: override.get(e.exerciseId) ?? e.sortOrder }))
    .sort((a, b) => a.sortOrder - b.sortOrder);
  /* eslint-enable @typescript-eslint/no-explicit-any */

  return (
    <SessionLogger
      date={planned.date}
      dow={planned.dow}
      sessionName={planned.session_name}
      budgetMin={planned.time_budget_min}
      warmupMin={planned.warmup_min ?? null}
      warmupNote={planned.warmup_note ?? null}
      headline={planned.headline ?? null}
      plannedSessionId={planned.id}
      exercises={exercises}
      initialSession={
        live
          ? {
              id: live.id,
              status: live.status,
              startedAt: live.started_at,
              pausedMs: Number(live.paused_ms ?? 0),
              pausedAt: live.paused_at,
              activeMs: live.active_ms === null ? null : Number(live.active_ms),
              representative: live.representative ?? true,
            }
          : null
      }
      initialSets={(logged ?? []).map((s) => ({
        exerciseId: s.exercise_id,
        setNumber: s.set_number,
        weightLbs: s.weight_lbs === null ? null : Number(s.weight_lbs),
        reps: s.reps,
      }))}
    />
  );
}
