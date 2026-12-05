/**
 * Parsing and validating a typed body weight.
 *
 * Pure and separate from the action so it can be tested without a database, and so the
 * same rules apply wherever a weight is entered.
 */

export interface ParsedWeight {
  ok: boolean;
  lbs?: number;
  error?: string;
}

/** Plausible range for an adult in pounds. Outside it, a typo is likelier than a reading. */
const MIN_LBS = 50;
const MAX_LBS = 600;

/**
 * Parses a weight the user typed.
 *
 * Rounded to one decimal, matching `body_metrics.weight_lbs` which is numeric(5,1). A
 * value with more precision than the column can hold would be truncated on write, and a
 * number that comes back different from the one typed is the kind of small dishonesty
 * that makes people stop trusting a log.
 */
export function parseWeight(input: string): ParsedWeight {
  const raw = input.trim().replace(/\s*(lbs?|pounds?)$/i, "").trim();
  if (!raw) return { ok: false, error: "Enter your weight." };

  // Rejected rather than coerced: Number("") is 0 and Number("1,5") is NaN, and a stray
  // character should be reported, not rounded away.
  if (!/^\d+(\.\d+)?$/.test(raw)) {
    return { ok: false, error: "Numbers only — for example 190 or 190.5." };
  }

  const n = Number(raw);
  if (!Number.isFinite(n)) return { ok: false, error: "That is not a number." };
  if (n < MIN_LBS || n > MAX_LBS) {
    return { ok: false, error: `That looks wrong — expected between ${MIN_LBS} and ${MAX_LBS} lb.` };
  }
  return { ok: true, lbs: Math.round(n * 10) / 10 };
}

/**
 * How a reading compares with the one before it.
 *
 * Returns null when there is nothing to compare against rather than a zero: "no change"
 * and "no previous reading" are different facts, and a dash says so.
 */
export function weightDelta(
  todayLbs: number,
  previousLbs: number | null,
): { lbs: number; direction: "up" | "down" | "flat" } | null {
  if (previousLbs === null) return null;
  const d = Math.round((todayLbs - previousLbs) * 10) / 10;
  return {
    lbs: Math.abs(d),
    direction: d > 0.05 ? "up" : d < -0.05 ? "down" : "flat",
  };
}
