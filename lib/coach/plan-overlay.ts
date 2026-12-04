/**
 * Applies draft-plan edits over what the model produced.
 *
 * `week_plans.raw_plan` is the exact JSON the model returned and is never rewritten — it
 * is the audit trail for a plan that looks wrong, and the baseline the learning loop
 * compares against. Amendments live in `plan_exercise_changes` and are folded in here,
 * both for display and at commit time, so one function decides what the plan "is" and the
 * two cannot disagree.
 *
 * Pure, so it is testable without a database.
 */

export interface PlanExercise {
  name: string;
  sets: number;
  target_weight: number | null;
  unit?: string;
  target_reps: string;
  rest_sec: number;
  superset_group: string | null;
  tag: string | null;
  coaching_note: string;
  /** True once the user added or swapped this in during review. */
  edited?: boolean;
}

export interface PlanSession {
  dow: string;
  date: string;
  session_name: string;
  time_budget_min: number;
  warmup_min: number;
  warmup_note: string;
  headline: string;
  exercises: PlanExercise[];
}

export interface PlanChange {
  sessionDate: string;
  exerciseName: string;
  change: "added" | "removed";
  replacesName: string | null;
  targetWeight: number | null;
  targetReps: string | null;
  restSec: number | null;
  sets: number | null;
  coachingNote: string | null;
  sortOrder: number | null;
}

/**
 * The plan as amended.
 *
 * A removal takes the exercise out; an addition is inserted at the position of whatever it
 * replaced, so a swap lands in the slot it took over rather than at the end of the
 * session. A plain addition goes last.
 */
export function applyPlanOverlay(
  sessions: ReadonlyArray<PlanSession>,
  changes: ReadonlyArray<PlanChange>,
): PlanSession[] {
  if (!changes.length) return sessions.map((s) => ({ ...s, exercises: [...s.exercises] }));

  return sessions.map((session) => {
    const mine = changes.filter((c) => c.sessionDate === session.date);
    if (!mine.length) return { ...session, exercises: [...session.exercises] };

    const removed = new Set(
      mine.filter((c) => c.change === "removed").map((c) => c.exerciseName),
    );
    const additions = mine.filter((c) => c.change === "added");

    /*
     * Walk the original list and substitute in place, rather than removing and then
     * computing an insertion index.
     *
     * The first version did the latter and got two swaps in one session wrong: it counted
     * how many originals before the slot had survived, which ignores the additions already
     * inserted, so both replacements landed at index 0 and came out reversed. Walking the
     * original order sidesteps the arithmetic entirely — each slot is either kept,
     * replaced, or dropped — and cannot get the order wrong.
     */
    const bySlot = new Map<string, PlanChange>();
    const appended: PlanChange[] = [];
    for (const add of additions) {
      if (add.replacesName && session.exercises.some((e) => e.name === add.replacesName)) {
        bySlot.set(add.replacesName, add);
      } else {
        appended.push(add);
      }
    }

    const entryFor = (c: PlanChange): PlanExercise => ({
      name: c.exerciseName,
      sets: c.sets ?? 3,
      target_weight: c.targetWeight,
      target_reps: c.targetReps ?? "8",
      rest_sec: c.restSec ?? 60,
      superset_group: null,
      tag: null,
      coaching_note: c.coachingNote ?? "",
      edited: true,
    });

    const out: PlanExercise[] = [];
    const seen = new Set<string>();
    for (const e of session.exercises) {
      const sub = bySlot.get(e.name);
      // Checked before the removal: a swap writes a `removed` row for the old exercise,
      // and the substitution has to win or the slot would simply vanish.
      if (sub) {
        if (!seen.has(sub.exerciseName)) {
          out.push(entryFor(sub));
          seen.add(sub.exerciseName);
        }
        continue;
      }
      if (removed.has(e.name)) continue;
      out.push(e);
      seen.add(e.name);
    }
    for (const add of appended) {
      // Already prescribed by the model: re-adding is a no-op, not a duplicate row.
      if (seen.has(add.exerciseName)) continue;
      out.push(entryFor(add));
      seen.add(add.exerciseName);
    }

    return { ...session, exercises: out };
  });
}
