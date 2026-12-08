/**
 * How long a session took, decided in one place.
 *
 * Three readers computed this separately — the coach's derivation, the Lift screen and the
 * Review screen — and they did not agree. The screens read `active_ms` alone; the coach
 * preferred `active_ms` and fell back to `reported_duration_min`.
 *
 * Both were wrong for the case that prompted this. A session performed in the morning and
 * logged in the evening has a real `active_ms` — the 27 seconds it took to tick the boxes —
 * and a true duration of 41 minutes that only the user knows. `active_ms` is present, so
 * the fallback never fires, and every screen reports half a minute.
 *
 * So the precedence is inverted: **a reported duration always wins.** It is only ever set
 * deliberately, by someone correcting the record, and a correction that loses to the thing
 * it is correcting is not a correction. The timer is the fallback, for the overwhelmingly
 * common case where nobody had to say anything.
 *
 * `active_ms` is deliberately not overwritten to make this work: the generated column is
 * computed from `started_at` and `ended_at`, and moving `ended_at` to 41 minutes later
 * would invent a clock — claiming the session ran until a time it did not. The two facts
 * are kept separately because they are two different facts.
 */

export interface SessionTiming {
  /** The generated column: wall clock between start and finish, less pauses. */
  activeMs: number | string | null;
  /** Minutes the user stated. Set when the timer was not running for the real session. */
  reportedDurationMin: number | null;
}

/** Minutes a session took, or null when nothing is known. Never zero. */
export function sessionMinutes(s: SessionTiming): number | null {
  if (typeof s.reportedDurationMin === "number" && s.reportedDurationMin > 0) {
    return s.reportedDurationMin;
  }

  // Postgres numerics arrive as strings over PostgREST.
  const ms = typeof s.activeMs === "string" ? Number(s.activeMs) : s.activeMs;
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) return null;

  const minutes = Math.round(ms / 60_000);
  // A session the timer saw for under thirty seconds rounds to zero, and "0 min" reads as
  // a broken screen rather than as a missing number. Null is the honest answer: something
  // was logged, how long it took is not known.
  return minutes > 0 ? minutes : null;
}

/** Milliseconds, for the median calculation that works in ms. */
export function sessionMs(s: SessionTiming): number | null {
  const minutes = sessionMinutes(s);
  return minutes === null ? null : minutes * 60_000;
}
