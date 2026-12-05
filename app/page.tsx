import Link from "next/link";
import { redirect } from "next/navigation";

import { createClient, getUser } from "@/lib/supabase/server";
import { todayInTimezone } from "@/lib/coach/assemble";
import { TabBar } from "@/components/tab-bar";
import { WeightInput } from "@/components/weight-input";
import { SessionCard, type SessionSummary } from "@/components/session-card";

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
    .select("display_name, timezone, onboarded_at")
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
    .select("id, week_number, headline, starts_on")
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

  // A committed week exists. Exercises are fetched for every session, not just today:
  // seeing what is coming is most of why anyone opens the week, and a card that only
  // shows a session name tells you nothing you can act on.
  const { data: sessions } = await supabase
    .from("planned_sessions")
    .select(
      "id, date, dow, session_name, time_budget_min, warmup_min, warmup_note, headline, " +
        "planned_exercises(sort_order, sets, target_weight, target_reps, rest_sec, superset_group, tag, coaching_note, exercises(name))",
    )
    .eq("week_plan_id", activePlan.id)
    .order("date");

  const all = (sessions ?? []).map(toSummary);
  const todaySession = all.find((s) => s.date === today) ?? null;
  const upcoming = all.filter((s) => s.date > today);

  /*
   * What has actually been done against this plan.
   *
   * The page previously never read the sessions table, so it offered "Start session"
   * whether or not the session had been finished — and after a real workout it invited
   * the user to start the thing they had just completed, which reads as the app not having
   * noticed. The prescription alone cannot answer "have I done this"; only the session row
   * can.
   */
  const { data: doneRows, error: doneError } = await supabase
    .from("sessions")
    .select("planned_session_id, status, active_ms")
    .eq("user_id", user.id)
    .in(
      "planned_session_id",
      all.flatMap((s) => (s.id ? [s.id] : [])),
    );
  if (doneError) {
    throw new Error(`Could not load your sessions: ${doneError.message}. Reload and try again.`);
  }
  const stateOf = new Map(
    (doneRows ?? []).map((r) => [
      r.planned_session_id as string,
      { status: r.status as string, activeMs: r.active_ms === null ? null : Number(r.active_ms) },
    ]),
  );
  const todayState = todaySession?.id ? stateOf.get(todaySession.id) ?? null : null;

  /*
   * Today's weight and the one before it.
   *
   * On this screen because it is the one the app opens on, and because it is the highest
   * value per tap in the whole product: fifteen weeks of readings answered the question a
   * food diary was meant to answer, from five numbers rather than a hundred.
   */
  const { data: weights, error: weightError } = await supabase
    .from("body_metrics")
    .select("date, weight_lbs")
    .eq("user_id", user.id)
    .not("weight_lbs", "is", null)
    .order("date", { ascending: false })
    .limit(2);
  if (weightError) {
    throw new Error(`Could not load your weight log: ${weightError.message}. Reload and try again.`);
  }
  const rows = (weights ?? []).map((w) => ({
    date: w.date as string,
    lbs: Number(w.weight_lbs),
  }));
  const todayWeight = rows.find((r) => r.date === today) ?? null;
  // The most recent reading that is not today's, so the comparison is against a different
  // day rather than against itself.
  const priorWeight = rows.find((r) => r.date !== today) ?? null;
  const todayDone = todayState?.status === "completed";
  const todayRunning = todayState?.status === "active" || todayState?.status === "paused";

  return (
    <>
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-4 px-5 pb-6 pt-6">
        <header className="flex items-baseline justify-between">
          <span className="font-mono text-[11px] font-bold uppercase tracking-[0.16em] text-steel">
            {firstName(profile.display_name)}
          </span>
          <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-steel">
            Week {activePlan.week_number}
          </span>
        </header>

        {todaySession ? (
          <>
            <div className="flex flex-col gap-3.5 rounded-[20px] bg-sage p-5 text-ink">
              <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-ink/60">
                {longDow(todaySession.dow)} · today
                {todayDone
                  ? ` · done${
                      todayState?.activeMs
                        ? ` in ${Math.round(todayState.activeMs / 60_000)} min`
                        : ""
                    }`
                  : todayRunning
                    ? " · in progress"
                    : ""}
              </span>
              <div>
                <div className="font-display text-[30px] font-semibold uppercase leading-none tracking-[-0.03em]">
                  {todaySession.sessionName}
                </div>
                <div className="mt-1.5 text-[13px] font-medium text-ink/70">
                  {todaySession.exercises.length} exercises · {todaySession.timeBudgetMin} min
                </div>
              </div>
              {todaySession.headline && (
                <p className="text-[13px] leading-snug text-ink/75">{todaySession.headline}</p>
              )}
              <Link
                href={`/session/${todaySession.date}`}
                className="w-full rounded-full bg-ink px-4 py-3.5 text-center font-sans text-[14px] font-bold uppercase tracking-[0.1em] text-sage"
              >
                {todayDone ? "See the recap" : todayRunning ? "Resume session" : "Start session"}
              </Link>
            </div>
            {/* Open by default: this is the session you are about to do. */}
            <SessionCard session={todaySession} defaultOpen accent="sage" />
            <WeightInput
              todayLbs={todayWeight?.lbs ?? null}
              previousLbs={priorWeight?.lbs ?? null}
              previousDate={priorWeight?.date ?? null}
            />
          </>
        ) : (
          <div className="flex flex-col gap-2 rounded-[20px] border border-line bg-card p-5">
            <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted">
              Today
            </span>
            <div className="font-display text-[26px] font-semibold uppercase leading-none tracking-[-0.03em] text-bone">
              Rest day
            </div>
            <p className="text-[13px] text-muted">
              Nothing scheduled. Still worth weighing in.
            </p>
          </div>
        )}

        {/*
          Outside the branches on purpose: a rest day is the day it matters most, and it is
          the one day there would otherwise be nothing at all to do here.
        */}
        {!todaySession && (
          <WeightInput
            todayLbs={todayWeight?.lbs ?? null}
            previousLbs={priorWeight?.lbs ?? null}
            previousDate={priorWeight?.date ?? null}
          />
        )}

        {upcoming.length > 0 && (
          <div className="flex flex-col gap-[7px]">
            <span className="font-sans text-[10px] font-bold uppercase tracking-[0.12em] text-muted">
              Rest of the week
            </span>
            {upcoming.map((s) => (
              <SessionCard key={s.date} session={s} />
            ))}
          </div>
        )}
      </main>
      <TabBar active="lift" />
    </>
  );
}

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Maps a planned_sessions row with its joined exercises into the card's shape. */
function toSummary(s: any): SessionSummary {
  return {
    id: s.id,
    dow: s.dow,
    date: s.date,
    sessionName: s.session_name,
    timeBudgetMin: s.time_budget_min,
    warmupMin: s.warmup_min ?? null,
    warmupNote: s.warmup_note ?? null,
    headline: s.headline ?? null,
    exercises: (s.planned_exercises ?? [])
      .slice()
      .sort((a: any, b: any) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
      .map((e: any) => ({
        name: e.exercises?.name ?? "Unknown exercise",
        sets: e.sets,
        targetReps: e.target_reps,
        targetWeight: e.target_weight === null ? null : Number(e.target_weight),
        restSec: e.rest_sec ?? 60,
        supersetGroup: e.superset_group ?? null,
        tag: e.tag ?? null,
        coachingNote: e.coaching_note ?? "",
      })),
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

function firstName(name: string | null): string {
  return (name ?? "").split(" ")[0] || "Welcome";
}

const DOW_LONG: Record<string, string> = {
  Mon: "Monday", Tue: "Tuesday", Wed: "Wednesday", Thu: "Thursday",
  Fri: "Friday", Sat: "Saturday", Sun: "Sunday",
};
const longDow = (d: string) => DOW_LONG[d] ?? d;
