"use server";

import { getUser, createClient } from "@/lib/supabase/server";
import { todayInTimezone } from "@/lib/coach/assemble";
import { parseWeight } from "@/lib/body/weight";

/**
 * Server Actions for the Lift screen.
 *
 * Re-checks authentication, because a Server Function is reachable by direct POST rather
 * than only through the UI.
 */

export interface WeightResult {
  ok: boolean;
  error?: string;
  lbs?: number;
  /** The date it was filed under, in the user's own timezone. */
  date?: string;
}

/**
 * Records today's weight.
 *
 * Upserts on (user_id, date), which the table already enforces: weighing twice in a day
 * is a correction, not a second reading, and two rows for one morning would make any
 * trend line jump for no reason.
 *
 * The date is computed in the user's timezone rather than with current_date or
 * toISOString(). Both are UTC, and between local midnight and UTC midnight they file the
 * reading under tomorrow — the same bug that once reported eleven sessions as ten.
 */
export async function logWeight(input: string): Promise<WeightResult> {
  const parsed = parseWeight(input);
  if (!parsed.ok || parsed.lbs === undefined) {
    return { ok: false, error: parsed.error ?? "That weight could not be read." };
  }

  const user = await getUser();
  if (!user) return { ok: false, error: "You are not signed in." };

  const supabase = await createClient();
  const { data: profile } = await supabase
    .from("profiles")
    .select("timezone")
    .eq("id", user.id)
    .maybeSingle();

  const date = todayInTimezone(profile?.timezone ?? "UTC");

  const { error } = await supabase
    .from("body_metrics")
    .upsert(
      { user_id: user.id, date, weight_lbs: parsed.lbs },
      { onConflict: "user_id,date" },
    );

  if (error) return { ok: false, error: error.message };
  return { ok: true, lbs: parsed.lbs, date };
}

/* ------------------------------------------------------------------ *
 * Nutrition — one tap each
 * ------------------------------------------------------------------ */

export interface SimpleResult {
  ok: boolean;
  error?: string;
}

/**
 * Records today's protein and calorie buckets.
 *
 * Upsert on (user_id, date): changing your mind later in the day is a correction, not a
 * second day. The bucket is stored as a bucket and never expanded into a number — a weekly
 * average built from fabricated midpoints would look precise and be fiction.
 */
export async function logNutrition(args: {
  protein?: "hit" | "solid" | "low" | "missed" | null;
  calories?: "under" | "on_target" | "over" | null;
  /**
   * The day being logged. Defaults to the user's today.
   *
   * It used to be today and only today, which made the Lift screen's day strip a lie: the
   * nutrition row stayed on today's values whatever day was selected, and a tap meant for
   * Saturday was written to Tuesday.
   */
  date?: string;
}): Promise<SimpleResult> {
  const user = await getUser();
  if (!user) return { ok: false, error: "You are not signed in." };

  const supabase = await createClient();
  const { data: profile } = await supabase
    .from("profiles")
    .select("timezone")
    .eq("id", user.id)
    .maybeSingle();
  const today = todayInTimezone(profile?.timezone ?? "UTC");

  const date = args.date ?? today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return { ok: false, error: "That is not a date." };
  }
  // Checked on the server, not only hidden in the UI: a Server Function is reachable by
  // direct POST, and there is no such thing as what you ate tomorrow.
  if (date > today) {
    return { ok: false, error: "That day has not happened yet." };
  }

  // Only the field that was tapped is written, so tapping protein does not erase a
  // calorie answer given earlier in the day.
  const patch: Record<string, unknown> = { user_id: user.id, date, updated_at: new Date().toISOString() };
  if (args.protein !== undefined) patch.protein_bucket = args.protein;
  if (args.calories !== undefined) patch.calorie_bucket = args.calories;

  const { error } = await supabase
    .from("nutrition_daily")
    .upsert(patch, { onConflict: "user_id,date" });
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

/* ------------------------------------------------------------------ *
 * Activity outside the gym
 * ------------------------------------------------------------------ */

/**
 * Logs a sport, walk, cardio session or PT appointment.
 *
 * PT is the one that matters most. `user_activities` is empty, so the stored rule "never
 * schedule leg press the day after PT" has never been able to fire — the coach is told the
 * rule and never told which days PT falls on. Every PT row logged here is the input that
 * rule has always needed.
 */
export async function logActivity(args: {
  kind: "sport" | "cardio" | "pt" | "walk" | "other";
  name: string;
  minutes: number | null;
  date?: string;
}): Promise<SimpleResult> {
  const name = args.name.trim();
  if (!name) return { ok: false, error: "Give it a name." };
  if (args.date && !/^\d{4}-\d{2}-\d{2}$/.test(args.date)) {
    return { ok: false, error: "That is not a date." };
  }
  if (args.minutes !== null && (args.minutes < 1 || args.minutes > 600)) {
    return { ok: false, error: "Minutes should be between 1 and 600." };
  }

  const user = await getUser();
  if (!user) return { ok: false, error: "You are not signed in." };

  const supabase = await createClient();
  const { data: profile } = await supabase
    .from("profiles")
    .select("timezone")
    .eq("id", user.id)
    .maybeSingle();

  const today = todayInTimezone(profile?.timezone ?? "UTC");
  const date = args.date ?? today;
  if (date > today) {
    return { ok: false, error: "That day has not happened yet." };
  }

  const { error } = await supabase.from("activity_log").insert({
    user_id: user.id,
    // Defaults to today in the user's timezone; an explicit date lets a missed day be
    // filled in afterwards.
    date,
    kind: args.kind,
    name,
    minutes: args.minutes,
  });
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

/**
 * Marks a prescribed day as deliberately skipped.
 *
 * The distinction matters to the coach and the two signals are opposite: a deliberate skip
 * is a decision to respect, a day that keeps being missed is a day to stop scheduling. With
 * no way to say which, every unperformed day read as the second.
 *
 * The database refuses a day that already has logged sets — a day both trained and skipped
 * makes adherence uncountable, and nothing downstream would report an error.
 */
export async function skipDay(date: string, reason?: string): Promise<SimpleResult> {
  const user = await getUser();
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, error: "That is not a date." };

  const supabase = await createClient();
  const { error } = await supabase.rpc("skip_planned_session", {
    p_date: date,
    p_reason: reason?.trim() || null,
  });
  if (error) return { ok: false, error: error.message };

  return { ok: true };
}

/** Undoes a skip. Skipping is one tap, so undoing it is too. */
export async function unskipDay(date: string): Promise<SimpleResult> {
  const user = await getUser();
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, error: "That is not a date." };

  const supabase = await createClient();
  const { error } = await supabase.rpc("unskip_planned_session", { p_date: date });
  if (error) return { ok: false, error: error.message };

  return { ok: true };
}
