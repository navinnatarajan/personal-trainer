import { redirect } from "next/navigation";

import { getUser, createClient } from "@/lib/supabase/server";
import { getGenerationStatus, serviceClient } from "@/lib/coach/run-generation";
import { rebuildInfo } from "./actions";
import { PlanScreen } from "./plan-screen";
import { TabBar } from "@/components/tab-bar";
import { checkinState, spanLabel } from "@/lib/lift/checkin";
import { addDays, nextWeekStart } from "@/lib/coach/run-generation";
import { todayInTimezone } from "@/lib/coach/assemble";

export default async function PlanPage() {
  const user = await getUser();
  if (!user) redirect("/login");

  const supabase = await createClient();
  const { data: profile, error } = await supabase
    .from("profiles")
    .select("onboarded_at, checkin_dow, timezone")
    .eq("id", user.id)
    .maybeSingle();

  // A read failure must not look like an empty state — the user would reasonably try to
  // generate a plan on top of one that already exists.
  if (error) {
    throw new Error(`Could not load your profile: ${error.message}. Reload and try again.`);
  }
  if (!profile?.onboarded_at) redirect("/onboarding");

  const [status, rebuild, dayPrefs, activePlan] = await Promise.all([
    getGenerationStatus(serviceClient(), user.id),
    rebuildInfo(),
    supabase
      .from("day_preferences")
      .select("dow, can_train, duration_min")
      .eq("user_id", user.id),
    supabase
      .from("week_plans")
      .select("starts_on, ends_on")
      .eq("user_id", user.id)
      .eq("status", "active")
      .maybeSingle(),
  ]);

  // Prefills the check-in's day editor. A read failure here must not silently present an
  // empty week as the user's usual one — they would correct it by hand without knowing
  // anything was wrong, and the correction would be stored as this week's override.
  if (dayPrefs.error) {
    throw new Error(
      `Could not load your usual week: ${dayPrefs.error.message}. Reload and try again.`,
    );
  }

  // The same rule the Lift screen uses. They disagreed before: Lift said the check-in was
  // overdue and linked here, where nothing offered one.
  const today = todayInTimezone(profile.timezone ?? "UTC");
  const plan = activePlan.data
    ? { startsOn: activePlan.data.starts_on as string, endsOn: activePlan.data.ends_on as string }
    : null;
  const state = checkinState({
    today,
    checkinDow: profile.checkin_dow ?? 7,
    plan,
  });
  const nextStart = nextWeekStart(profile.timezone ?? "UTC");

  return (
    <>
      <PlanScreen
        checkin={{
          due: state.due,
          daysAway: state.daysAway,
          planExhausted: state.planExhausted,
          nextSpan: spanLabel(nextStart, addDays(nextStart, 6)),
        }}
        initialStatus={status}
        checkinDow={profile.checkin_dow}
        rebuild={rebuild}
        standingDays={(dayPrefs.data ?? []).map((d) => ({
          dow: d.dow as number,
          canTrain: d.can_train as boolean,
          durationMin: (d.duration_min ?? null) as number | null,
        }))}
      />
      <TabBar active="plan" />
    </>
  );
}
