import Link from "next/link";
import { redirect } from "next/navigation";

import { createClient, getUser } from "@/lib/supabase/server";
import { todayInTimezone } from "@/lib/coach/assemble";
import { TabBar } from "@/components/tab-bar";
import { LiftWeek } from "@/components/lift-week";
import { addDays, buildWeek, isoDow, mondayOf } from "@/lib/lift/week";
import { checkinState } from "@/lib/lift/checkin";
import { sessionMinutes } from "@/lib/session/duration";

const DOW_SHORT = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
import { bmrKcal, calorieTarget, proteinTargetG, type CalorieBucket, type ProteinBucket } from "@/lib/nutrition/buckets";

/**
 * Lift — what you see when you open the app.
 *
 * One job: get from standing in the gym doorway to the first set without reading. So the
 * page routes on state rather than presenting choices: no plan means there is nothing to
 * do here but build one, and saying that plainly beats a dashboard full of empty tiles.
 */
export default async function HomePage() {
  // Verified against the auth server rather than decoded from the cookie. proxy.ts already
  // redirects anonymous users, but that is a convenience — this is the real check.
  const user = await getUser();
  if (!user) redirect("/login");

  const supabase = await createClient();
  const { data: profile, error } = await supabase
    .from("profiles")
    .select("display_name, timezone, onboarded_at, checkin_dow, height_in, birth_year, sex")
    .eq("id", user.id)
    .maybeSingle();

  if (error) {
    throw new Error(`Could not load your profile: ${error.message}. Reload and try again.`);
  }

  // The signup trigger creates the profile row, so its existence proves nothing.
  if (!profile?.onboarded_at) redirect("/onboarding");

  const timezone = profile.timezone ?? "UTC";
  const today = todayInTimezone(timezone);

  const { data: activePlan } = await supabase
    .from("week_plans")
    .select("id, week_number, headline, starts_on, ends_on, notes")
    .eq("user_id", user.id)
    .eq("status", "active")
    .maybeSingle();

  // Nothing committed yet: the only useful action is building a week.
  if (!activePlan) {
    const { data: draft } = await supabase
      .from("week_plans")
      .select("status")
      .eq("user_id", user.id)
      .in("status", ["draft", "generating"])
      .maybeSingle();

    return (
      <>
        <main className="mx-auto flex w-full max-w-md flex-1 flex-col px-5 pb-6 pt-10">
          <p className="font-mono text-[11px] font-bold uppercase tracking-[0.16em] text-steel">
            {firstName(profile.display_name)}
          </p>
          <h1 className="mt-3 font-display text-[30px] font-semibold uppercase leading-[1.03] tracking-[-0.03em] text-bone">
            No week yet
          </h1>
          <p className="mt-3 text-[14px] leading-relaxed text-muted">
            {draft?.status === "generating"
              ? "A plan is being built right now."
              : draft?.status === "draft"
                ? "You have a plan waiting to be reviewed."
                : "Tell the coach what is going on this week and it will build you one."}
          </p>
          <Link
            href="/plan"
            className="mt-7 w-full rounded-full bg-sage px-5 py-3.5 text-center font-sans text-[14px] font-bold uppercase tracking-[0.1em] text-ink"
          >
            {draft ? "See it" : "Build my week"}
          </Link>
        </main>
        <TabBar active="lift" />
      </>
    );
  }

  /*
   * The week, assembled once and handed to the client.
   *
   * Three queries rather than one join: the prescription, what was actually done, and the
   * weight log. Sessions are fetched by DATE RANGE across the whole calendar week, not by
   * planned_session_id — a session done outside the plan is exactly what a week overview
   * should surface, and keying on the plan is what made one invisible.
   */
  /*
   * Anchored on today once the plan has run out.
   *
   * It was always the plan's start, which is right while the plan covers today and wrong
   * the moment it does not. On Monday 7 Dec with a plan that ran 3–6 Dec, the strip showed
   * 30 Nov – 6 Dec: a week with no "today" in it, no today-outline anywhere, and the day
   * the user was standing in nowhere on screen.
   */
  const planCoversToday =
    activePlan.starts_on <= today && today <= (activePlan.ends_on ?? activePlan.starts_on);
  const anchorDate = planCoversToday ? activePlan.starts_on : today;

  const monday = mondayOf(anchorDate);
  const sunday = addDays(monday, 6);

  const [plannedRes, actualRes, weightRes, nutritionRes, activityRes] = await Promise.all([
    supabase
      .from("planned_sessions")
      .select(
        "id, date, session_name, time_budget_min, warmup_min, headline, skipped_at, skip_reason, " +
          "planned_exercises(sort_order, sets, target_weight, target_reps, rest_sec, tag, " +
          "coaching_note, exercises(name, muscle_group))",
      )
      .eq("user_id", user.id)
      .gte("date", monday)
      .lte("date", sunday)
      .order("date"),
    supabase
      .from("sessions")
      .select(
        "date, session_name, status, data_quality, representative, active_ms, reported_duration_min, " +
          "planned_session_id, set_logs(id)",
      )
      .eq("user_id", user.id)
      .gte("date", monday)
      .lte("date", sunday)
      .order("date"),
    supabase
      .from("body_metrics")
      .select("date, weight_lbs")
      .eq("user_id", user.id)
      .not("weight_lbs", "is", null)
      .order("date", { ascending: false })
      .limit(2),
    /*
     * The whole week, not just today.
     *
     * These were `eq("date", today)`, which made the day strip a lie: selecting Saturday
     * still showed today's protein and today's activities, and a tap meant for Saturday
     * was written to today. Fetched by range like the plan and the sessions are.
     */
    supabase
      .from("nutrition_daily")
      .select("date, protein_bucket, calorie_bucket")
      .eq("user_id", user.id)
      .gte("date", monday)
      .lte("date", sunday),
    supabase
      .from("activity_log")
      .select("id, date, kind, name, minutes")
      .eq("user_id", user.id)
      .gte("date", monday)
      .lte("date", sunday)
      .order("date"),
  ]);

  // Thrown rather than ignored. A silently empty week shows a planned session as absent,
  // and the user acts on what the screen says — the same failure as the swap that rendered
  // as nothing because its query error was discarded.
  for (const [what, res] of [
    ["the week's plan", plannedRes],
    ["your sessions", actualRes],
    ["your weight log", weightRes],
    ["the week's activity", activityRes],
    ["the week's nutrition", nutritionRes],
  ] as const) {
    if (res.error) {
      throw new Error(`Could not load ${what}: ${res.error.message}. Reload and try again.`);
    }
  }

  /* eslint-disable @typescript-eslint/no-explicit-any */
  const plannedDays = ((plannedRes.data ?? []) as any[]).map((s) => {
    const exercises = (s.planned_exercises ?? [])
      .slice()
      .sort((a: any, b: any) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
      .map((e: any) => ({
        name: e.exercises?.name ?? "Unknown exercise",
        group: e.exercises?.muscle_group ?? "Other",
        sets: e.sets as number,
        reps: e.target_reps as string,
        weight: e.target_weight === null ? null : Number(e.target_weight),
        restSec: (e.rest_sec ?? 75) as number,
        tag: (e.tag ?? null) as string | null,
        note: (e.coaching_note ?? "") as string,
      }));
    const groups: Record<string, number> = {};
    for (const e of exercises) groups[e.group] = (groups[e.group] ?? 0) + 1;
    return {
      date: s.date as string,
      id: s.id as string,
      name: s.session_name as string,
      headline: (s.headline ?? "") as string,
      skippedAt: (s.skipped_at ?? null) as string | null,
      skipReason: (s.skip_reason ?? null) as string | null,
      budget: s.time_budget_min as number,
      warmupMin: (s.warmup_min ?? null) as number | null,
      // The model cannot express a rest day in the schema, so it names one. Recorded in
      // FEEDBACK.md as a schema gap; matching on the name is the honest workaround.
      isRest: /rest/i.test(s.session_name as string),
      exercises,
      groups,
    };
  });

  const actualDays = ((actualRes.data ?? []) as any[]).map((r) => ({
    date: r.date as string,
    name: (r.session_name ?? "Session") as string,
    status: r.status as string,
    sets: (r.set_logs?.length ?? 0) as number,
    minutes: sessionMinutes({
      activeMs: r.active_ms,
      reportedDurationMin: r.reported_duration_min ?? null,
    }),
    attendanceOnly: r.data_quality === "attendance_only",
    unplanned: !r.planned_session_id,
    representative: (r.representative ?? true) as boolean,
  }));

  const weightRows = ((weightRes.data ?? []) as any[]).map((w) => ({
    date: w.date as string,
    lbs: Number(w.weight_lbs),
  }));
  /* eslint-enable @typescript-eslint/no-explicit-any */

  const week = buildWeek({
    anchorDate,
    today,
    checkinDow: profile.checkin_dow ?? 7,
    planned: plannedDays,
    actual: actualDays,
  });

  /*
   * Today's calorie target depends on what kind of day it is, and that is decided by what
   * was logged rather than what was planned: a planned gym day he skipped is a rest day
   * for this purpose.
   */
  const todayCell = week.find((c) => c.isToday) ?? null;
  const dayType: "rest" | "gym" | "sport" =
    todayCell?.actual && todayCell.actual.sets > 0
      ? "gym"
      : /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
        ((activityRes.data ?? []) as any[]).some(
            (a) => a.kind === "sport" && a.date === today,
          )
        ? "sport"
        : "rest";

  const bmr = bmrKcal({
    weightLbs: weightRows[0]?.lbs ?? null,
    heightIn: profile.height_in ? Number(profile.height_in) : null,
    birthYear: profile.birth_year ?? null,
    sex: profile.sex ?? null,
    asOfYear: Number(today.slice(0, 4)),
  });
  const calTarget = calorieTarget(bmr, dayType);

  /*
   * The check-in reminder, quiet until it is due.
   *
   * A call to action that shouts two days early is one you learn to ignore, and that
   * failure is already a stored coaching rule — so before the day this is information with
   * no button, because there is nothing behind a button until /plan can actually be run.
   */
  /*
   * From the shared rule, not computed here.
   *
   * It used to look for the check-in weekday inside whatever week the strip happened to be
   * showing. Once the strip moved to the current week that became "Sunday is 6 days away"
   * on a Monday with no plan at all — the reminder went quiet at exactly the moment it
   * mattered most. `checkinState` reads the active plan's span instead.
   */
  const state = checkinState({
    today,
    checkinDow: profile.checkin_dow ?? 7,
    plan: { startsOn: activePlan.starts_on, endsOn: activePlan.ends_on },
  });

  const checkin = state.due
    ? {
        label: state.planExhausted
          ? "This week is done — check in"
          : state.daysAway === 0
            ? "Check in today"
            : `Check-in is ${-state.daysAway} day${state.daysAway === -1 ? "" : "s"} overdue`,
        sub: `Builds week ${activePlan.week_number + 1} from what you logged`,
        due: true,
      }
    : {
        label: `Check in ${DOW_SHORT[isoDow(state.dueOn)]}`,
        sub: `${state.daysAway} day${state.daysAway === 1 ? "" : "s"} away · builds week ${
          activePlan.week_number + 1
        }`,
        due: false,
      };

  /* eslint-disable @typescript-eslint/no-explicit-any */
  const dailyByDate: Record<
    string,
    {
      protein: ProteinBucket | null;
      calories: CalorieBucket | null;
      activities: Array<{ kind: string; name: string; minutes: number | null }>;
    }
  > = {};
  for (const c of week) {
    dailyByDate[c.date] = { protein: null, calories: null, activities: [] };
  }
  for (const n of (nutritionRes.data ?? []) as any[]) {
    const slot = dailyByDate[n.date as string];
    if (!slot) continue;
    slot.protein = (n.protein_bucket ?? null) as ProteinBucket | null;
    slot.calories = (n.calorie_bucket ?? null) as CalorieBucket | null;
  }
  for (const a of (activityRes.data ?? []) as any[]) {
    const slot = dailyByDate[a.date as string];
    if (!slot) continue;
    slot.activities.push({
      kind: a.kind as string,
      name: a.name as string,
      minutes: (a.minutes ?? null) as number | null,
    });
  }
  /* eslint-enable @typescript-eslint/no-explicit-any */

  return (
    <>
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col px-5 pb-6 pt-6">
        <LiftWeek
          week={week}
          today={today}
          weekNumber={activePlan.week_number}
          firstName={firstName(profile.display_name)}
          checkin={checkin}
          weekNote={(activePlan.notes ?? null) as string | null}
          weight={{
            todayLbs: weightRows.find((r) => r.date === today)?.lbs ?? null,
            previousLbs: weightRows.find((r) => r.date !== today)?.lbs ?? null,
            previousDate: weightRows.find((r) => r.date !== today)?.date ?? null,
          }}
          daily={{
            proteinTarget: proteinTargetG(weightRows[0]?.lbs ?? null),
            calorieTarget: calTarget?.target ?? null,
            dayType,
            // Keyed by date so the screen can show the day that is selected rather than
            // always today — which is what it did, making the day strip a lie.
            byDate: dailyByDate,
          }}
        />
      </main>
      <TabBar active="lift" />
    </>
  );
}

function firstName(name: string | null): string {
  return (name ?? "").split(" ")[0] || "Welcome";
}


