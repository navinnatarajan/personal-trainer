/** Weight units as they appear in the source tracker. */
export type Unit = "lb" | "/side" | "BW";

export type SessionStatus = "active" | "paused" | "completed" | "abandoned";

export interface Exercise {
  id: string;
  name: string;
  muscleGroup: string;
  equipment: string | null;
  unit: Unit;
  /** Smallest weight jump available for this exercise: DB 2.5, BB 5, machines vary. */
  incrementLbs: number;
}

export interface ExerciseTarget {
  exerciseId: string;
  baselineWeight: number | null;
  nextTarget: number | null;
}

export interface SetLog {
  id: string;
  sessionId: string;
  exerciseId: string;
  setNumber: number;
  weightLbs: number;
  /**
   * Nullable, and load-bearing. The source data contains "set done but rep count not
   * reported", and lib/progression.ts treats an unreported rep count as *not* clearing
   * the range — so incomplete logging can never earn a weight increase. Typing this as
   * `number` would make the type lie about the case the rule exists for.
   */
  reps: number | null;
  /** Reps in reserve. Null when not reported — common in the historical data. */
  rir: number | null;
  loggedAt: Date;
}

/**
 * One exercise's working sets within a single session, plus the rep range that was
 * prescribed. The rep range is required to judge progression: "8 reps" only means
 * "top of range" relative to a target.
 */
export interface ExerciseSession {
  exerciseId: string;
  date: Date;
  /** As prescribed, e.g. "8", "6-8", "10+". */
  targetReps: string;
  sets: Array<Pick<SetLog, "setNumber" | "weightLbs" | "reps" | "rir">>;
  /**
   * False when the user marked the session as not reflecting their current capacity.
   * Such a session still appears in history; it is skipped when choosing the reference
   * session for progression, so a deliberate deload cannot become the new working weight.
   */
  representative: boolean;
  /**
   * Where this exercise fell in the session: 1 is the first thing performed. Derived from
   * set_logs.logged_at, so it is only meaningful for sessions logged in the app — null
   * for imported history, where the timestamp is the import time.
   */
  position: number | null;
  /** Median seconds between this exercise's sets, where there were at least two. */
  restSec: number | null;
}

export type ProgressionAction =
  | "add_weight"
  | "add_reps"
  /** No history for this exercise — use the baseline and establish one. */
  | "establish_baseline";

export interface ProgressionState {
  exerciseId: string;
  action: ProgressionAction;
  /** Weight to prescribe next session. */
  nextWeight: number;
  /** Rep range to prescribe next session. */
  nextTargetReps: string;
  /** Human-readable justification, passed to the model as fact. */
  reason: string;
}
