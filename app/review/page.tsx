import { redirect } from "next/navigation";

import { createClient, getUser } from "@/lib/supabase/server";
import { assembleCoachContext, todayInTimezone } from "@/lib/coach/assemble";
import {
  findNeglectedMuscleGroups,
  summariseMuscleGroups,
} from "@/lib/coach/muscle-balance";
import { deriveConsistency, performedSessionGroups } from "@/lib/lift/review";
import { checkActualAgainstPrinciples } from "@/lib/coach/principles";
import { bmrKcal, calorieTarget, proteinTargetG } from "@/lib/nutrition/buckets";
import { ReviewScreen } from "@/components/review-screen";
import { TabBar } from "@/components/tab-bar";

/**
 * Review — the long-horizon view, built from the reviewed mockup.
 *
 * Three inputs you control, then the outcomes they produce. That framing came from review
 * and is better than the three questions it replaced: it separates what can be acted on
 * from what can only be watched, and it puts protein and calories where they belong — they
 * are behaviour outside the gym, an input, not a result.
 *
 * The coach's notes are generated from the derivations rather than written, because a note
 * that can drift from the numbers beneath it is worse than no note.
 */
export default async function ReviewPage() {
  const user = await getUser();
  if (!user) redirect("/login");

  const supabase = await createClient();
  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("timezone, onboarded_at, weight_lbs, height_in, birth_year, sex")
    .eq("id", user.id)
    .maybeSingle();
  if (profileError) {
    throw new Error(`Could not load your profile: ${profileError.message}. Reload and try again.`);
  }
  if (!profile?.onboarded_at) redirect("/onboarding");

  const today = todayInTimezone(profile.timezone ?? "UTC");

  const [ctx, exRes, sessRes, plannedRes, bodyRes, nutritionRes] = await Promise.all([
    assembleCoachContext(supabase, { userId: user.id, currentWeek: 1 }),
    supabase.from("exercises").select("id, name, muscle_group, preference").eq("user_id", user.id),
    supabase
      .from("sessions")
      .select("date, data_quality, status, active_ms, set_logs(id)")
      .eq("user_id", user.id)
      .eq("status", "completed")
      .order("date"),
    supabase.from("planned_sessions").select("date").eq("user_id", user.id),
    supabase
      .from("body_metrics")
      .select("date, weight_lbs, bodyfat_pct")
      .eq("user_id", user.id)
      .order("date"),
    supabase
      .from("nutrition_daily")
      .select("date, protein_bucket, calorie_bucket")
      .eq("user_id", user.id)
      .order("date", { ascending: false })
      .limit(28),
  ]);

  // Thrown, not ignored. A dashboard that silently loses a query shows an empty week as a
  // real one, and the reader has no way to tell.
  for (const [what, res] of [
    ["your exercise library", exRes],
    ["your sessions", sessRes],
    ["your plans", plannedRes],
    ["your body metrics", bodyRes],
    ["your protein and calorie log", nutritionRes],
  ] as const) {
    if (res.error) {
      throw new Error(`Could not load ${what}: ${res.error.message}. Reload and try again.`);
    }
  }

  /* eslint-disable @typescript-eslint/no-explicit-any */
  const exercises = ((exRes.data ?? []) as any[]).map((r) => ({
    id: r.id as string,
    name: r.name as string,
    muscleGroup: (r.muscle_group ?? "Other") as string,
    preference: (r.preference ?? "neutral") as string,
  }));

  const groups = summariseMuscleGroups({
    exercises,
    history: ctx.exerciseSessions,
    progression: ctx.progression,
    today,
    windowWeeks: 4,
  });

  // Prescription counts per group, so "planned and never done" is distinguishable from
  // "never planned" — the fix for each is the opposite.
  const { data: plannedEx } = await supabase
    .from("planned_exercises")
    .select("exercises(muscle_group)")
    .eq("user_id", user.id);
  const prescribed: Record<string, number> = {};
  for (const p of ((plannedEx ?? []) as any[])) {
    const g = p.exercises?.muscle_group;
    if (g) prescribed[g] = (prescribed[g] ?? 0) + 1;
  }
  const neglected = findNeglectedMuscleGroups(groups, prescribed, 4);

  // The principles, checked against what was actually performed rather than what was
  // planned. Built from ctx.exerciseSessions, which is already the window the rest of this
  // page reports on — grouping by date turns per-exercise rows into sessions, and the
  // muscle group comes from the library rather than being guessed from the name.
  // Taken from the context rather than written here. Verified against live data: asking
  // for 12 weeks while the history layer only loaded 4 silently reports every group as
  // under-trained, because the sessions are missing, not the training.
  const REVIEW_WEEKS = ctx.windowWeeks;
  const groupById = new Map(exercises.map((e) => [e.id, e.muscleGroup]));
  const windowStart = new Date(`${today}T00:00:00Z`);
  windowStart.setUTCDate(windowStart.getUTCDate() - REVIEW_WEEKS * 7);
  const windowStartIso = windowStart.toISOString().slice(0, 10);

  const performed = performedSessionGroups({
    history: ctx.exerciseSessions,
    groupById,
    since: windowStartIso,
  });
  const principleFindings = checkActualAgainstPrinciples({
    performed,
    weeks: REVIEW_WEEKS,
    availableGroups: [...new Set(exercises.map((e) => e.muscleGroup))],
  });

  const sessions = ((sessRes.data ?? []) as any[]).map((r) => ({
    date: r.date as string,
    attendanceOnly: r.data_quality === "attendance_only",
    minutes: r.active_ms ? Math.round(Number(r.active_ms) / 60_000) : null,
  }));

  const plannedByWeek: Record<string, number> = {};
  for (const p of ((plannedRes.data ?? []) as any[])) {
    const d = new Date(`${p.date}T00:00:00Z`);
    const dow = d.getUTCDay() === 0 ? 7 : d.getUTCDay();
    d.setUTCDate(d.getUTCDate() - (dow - 1));
    const wk = d.toISOString().slice(0, 10);
    plannedByWeek[wk] = (plannedByWeek[wk] ?? 0) + 1;
  }

  const consistency = deriveConsistency({ sessions, plannedByWeek, today });

  const durations = sessions
    .map((s) => s.minutes)
    .filter((m): m is number => m !== null)
    .slice(-8);
  const overBudget = durations.filter((m) => m > 35).length;

  const weights = ((bodyRes.data ?? []) as any[])
    .filter((b) => b.weight_lbs !== null)
    .map((b) => ({ date: b.date as string, lbs: Number(b.weight_lbs) }));
  const bodyFat = ((bodyRes.data ?? []) as any[])
    .filter((b) => b.bodyfat_pct !== null)
    .map((b) => ({ date: b.date as string, pct: Number(b.bodyfat_pct) }));
  /* eslint-enable @typescript-eslint/no-explicit-any */

  const bmr = bmrKcal({
    weightLbs: weights.length ? weights[weights.length - 1].lbs : Number(profile.weight_lbs ?? 0) || null,
    heightIn: profile.height_in ? Number(profile.height_in) : null,
    birthYear: profile.birth_year ?? null,
    sex: profile.sex ?? null,
    asOfYear: Number(today.slice(0, 4)),
  });
  const gym = calorieTarget(bmr, "gym");

  /*
   * The coach's notes: one verdict per question, composed from the derivations above.
   *
   * Nothing here is written prose about his training — every clause is a number or a name
   * that came out of the data, so the note cannot say something the page contradicts.
   */
  const earned = groups.flatMap((g) => g.earned);
  const longestStall = groups
    .flatMap((g) => (g.starred?.lastMoved ? [{ g, st: g.starred }] : []))
    .sort((a, b) => a.st.lastMoved!.localeCompare(b.st.lastMoved!))[0];
  const untrained = groups.filter((g) => g.neverTrained).map((g) => g.group);
  const zeroWeeks = consistency.weeks.filter((w) => w.logged + w.attendance === 0).length;
  const weightDelta =
    weights.length > 1 ? weights[weights.length - 1].lbs - weights[0].lbs : null;

  // Buckets stay buckets. "hit" and "solid" are the buckets' own names, not reconstructed
  // gram counts — inventing a midpoint from a range would make up a number he never gave.
  // `hit or solid` is the pair that counts as a good day, which was his own framing: 160
  // against a 190 target is still good, 100 is not.
  const nutritionRows = (nutritionRes.data ?? []) as Array<{
    date: string;
    protein_bucket: string | null;
    calorie_bucket: string | null;
  }>;
  const nutritionDays = nutritionRows.length;
  const proteinDays = nutritionRows.filter((r) => r.protein_bucket !== null).length;
  const proteinGood = nutritionRows.filter(
    (r) => r.protein_bucket === "hit" || r.protein_bucket === "solid",
  ).length;

  // Computed once: the scorecard and the section-03 verdict must quote the same target.
  const proteinTarget = proteinTargetG(
    weights.length ? weights[weights.length - 1].lbs : null,
  );

  const notes: Array<{ section: string; q: string; verdict: string; detail: string }> = [
    {
      // Keyed to the section each one closes. They used to stack at the top of the page;
      // the answer now lands under the thing it is answering.
      section: "01",
      q: "Am I getting stronger?",
      verdict: earned.length
        ? `Yes, on ${earned.length} ${earned.length === 1 ? "lift" : "lifts"}.`
        : "Not this month.",
      detail: [
        earned.length
          ? `${earned.slice(0, 3).join(", ")}${
              earned.length > 3 ? ` and ${earned.length - 3} more` : ""
            } earned an increase.`
          : null,
        longestStall
          ? `${longestStall.st.name} has not moved since ${longestStall.st.lastMoved}.`
          : null,
        untrained.length ? `${untrained.join(" and ")} never logged at all.` : null,
      ]
        .filter(Boolean)
        .join(" "),
    },
    {
      section: "02",
      q: "Am I consistent?",
      verdict:
        consistency.thisWeek >= consistency.lifetimeRate
          ? `Holding — ${consistency.thisWeek} this week against a ${consistency.lifetimeRate.toFixed(1)} average.`
          : `Below your own average: ${consistency.thisWeek} this week against ${consistency.lifetimeRate.toFixed(1)}.`,
      detail: [
        `${consistency.totalSessions} sessions across ${consistency.weeksElapsed} weeks.`,
        zeroWeeks ? `${zeroWeeks} weeks with nothing.` : null,
        ctx.observed.medianSessionMin
          ? `Sessions run ${ctx.observed.medianSessionMin} min typically${
              overBudget ? `, ${overBudget} of the last ${durations.length} over 35` : ""
            }.`
          : null,
      ]
        .filter(Boolean)
        .join(" "),
    },
    {
      section: "04",
      q: "Is it showing up in the mirror?",
      verdict:
        weightDelta === null
          ? "Not enough readings yet."
          : Math.abs(weightDelta) < 1
            ? "No — weight has not moved."
            : `${weightDelta > 0 ? "Up" : "Down"} ${Math.abs(weightDelta).toFixed(1)} lb.`,
      detail: [
        weights.length
          ? `${weights[weights.length - 1].lbs.toFixed(1)} lb now, ${weights[0].lbs.toFixed(
              1,
            )} on ${weights[0].date}.`
          : null,
        bodyFat.length < 2
          ? "Body fat has one reading or none, so weight is the only outcome measure available."
          : null,
        nutritionDays === 0
          ? "Protein and calories: nothing logged yet."
          : `Protein logged on ${proteinDays} of the last ${nutritionDays} days with any entry` +
            `${proteinGood ? `, hit or solid on ${proteinGood} of them` : ""}.`,
      ]
        .filter(Boolean)
        .join(" "),
    },
    {
      // Section 03 had no verdict because there was nothing logged to answer with. There
      // is now, so it gets the same treatment as the rest rather than being the one
      // section that ends without an answer.
      section: "03",
      q: "Am I eating for it?",
      verdict:
        nutritionDays === 0
          ? "Nothing logged yet."
          : proteinGood >= Math.ceil(proteinDays / 2)
            ? `Mostly, yes — ${proteinGood} of ${proteinDays} days hit or solid.`
            : `Not yet — ${proteinGood} of ${proteinDays} logged days hit or solid.`,
      detail: [
        proteinTarget ? `Target is ${proteinTarget} g protein.` : null,
        nutritionDays === 0
          ? "One tap a day on Lift is enough to make this section mean something."
          : `${nutritionDays} days logged in the last four weeks.`,
      ]
        .filter(Boolean)
        .join(" "),
    },
  ];

  return (
    <>
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col px-5 pb-6 pt-6">
        <ReviewScreen
          notes={notes}
          groups={groups}
          neglected={neglected}
          principleFindings={principleFindings}
          consistency={consistency}
          medianSessionMin={ctx.observed.medianSessionMin}
          overBudget={overBudget}
          recentDurations={durations.length}
          weights={weights}
          bodyFat={bodyFat}
          nutrition={{
            proteinTarget,
            calorieTarget: gym?.target ?? null,
          }}
        />
      </main>
      <TabBar active="review" />
    </>
  );
}
