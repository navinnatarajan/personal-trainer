/**
 * Pre-fill values for the session logger's set inputs.
 *
 * Pure and dependency-free on purpose: the logger is a client component that imports
 * server actions, so anything testable has to live outside it.
 */

/**
 * The rep count to pre-fill from a prescription, or "" when there isn't one.
 *
 * `target_reps` is free text, because the model writes things like "10 per set" and
 * "stop 2 short of failure". Only a LEADING integer counts, and that restriction is the
 * whole point: a looser search for the first number anywhere turns "stop 2 short of
 * failure" into a two-rep target, which is both wrong and plausible enough to go
 * unnoticed. A prescription that is a sentence pre-fills nothing and keeps its
 * placeholder, which is the honest answer.
 */
export function prefillReps(targetReps: string): string {
  const m = targetReps.trim().match(/^(\d+)/);
  return m ? m[1] : "";
}

/** The weight to pre-fill. Bodyweight and "find it" both pre-fill nothing. */
export function prefillWeight(unit: string, targetWeight: number | null): string {
  if (unit === "BW" || targetWeight === null) return "";
  return String(targetWeight);
}

/**
 * The draft values for one set, falling back to the prescription.
 *
 * A fallback rather than seeding state on arrival. Exercises can appear mid-session now,
 * and the alternative — an effect that notices new props and writes drafts for them — is
 * a render/setState cascade of exactly the kind the rest of this screen was rewritten to
 * avoid. Deriving the value costs nothing and cannot get out of sync.
 */
export function draftFor(
  drafts: Record<string, { weight: string; reps: string }>,
  exerciseId: string,
  setNumber: number,
  prescription: { unit: string; targetWeight: number | null; targetReps: string },
): { weight: string; reps: string } {
  const existing = drafts[`${exerciseId}:${setNumber}`];
  if (existing) return existing;
  return {
    weight: prefillWeight(prescription.unit, prescription.targetWeight),
    reps: prefillReps(prescription.targetReps),
  };
}
