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
