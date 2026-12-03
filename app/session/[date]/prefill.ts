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
