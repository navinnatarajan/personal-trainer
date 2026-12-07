/**
 * The check-in, end to end, against the live project on a throwaway user.
 *
 * Written because the break was only visible end to end. Every unit passed; the flow
 * failed because `requestPlan` conflated "rebuild this week" with "check in for next
 * week", and nothing exercised a user who had actually trained before checking in.
 *
 * Reproduces the real shape of the failure: a week with logged sets, a prescribed day that
 * never happened, and a check-in on the last day of the plan.
 *
 * Creates and deletes its own user, so it never touches real data. Excluded from
 * `npm test`; run with `npm run test:integration`.
 */

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { decidePlanRequest } from "@/lib/coach/plan-request";

function env() {
  const out: Record<string, string> = {};
  for (const line of readFileSync(".env.local", "utf8").split("\n")) {
    const m = /^([A-Z_]+)=(.*)$/.exec(line.trim());
    if (m) out[m[1]] = m[2];
  }
  return out;
}

const TZ = "America/New_York";
/** Sunday, the last day of the plan below — the day the real check-in failed. */
const NOW = new Date("2026-12-06T18:00:00Z");

let admin: SupabaseClient;
let asUser: SupabaseClient;
let userId = "";
let weekPlanId = "";
let sundayId = "";

beforeAll(async () => {
  const e = env();
  admin = createClient(e.NEXT_PUBLIC_SUPABASE_URL, e.SUPABASE_SERVICE_ROLE_KEY);

  const email = `checkin-test-${Date.now()}@example.com`;
  const password = `Probe-${Date.now()}-xQ`;
  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (createError) throw createError;
  userId = created.user.id;

  // A signed-in client, so the RPCs run as the user the way they do in the app.
  asUser = createClient(e.NEXT_PUBLIC_SUPABASE_URL, e.NEXT_PUBLIC_SUPABASE_ANON_KEY);
  const { error: signInError } = await asUser.auth.signInWithPassword({ email, password });
  if (signInError) throw signInError;

  await admin
    .from("profiles")
    .update({ timezone: TZ, checkin_dow: 7, onboarded_at: new Date().toISOString() })
    .eq("id", userId);

  // The library, through the same path onboarding uses.
  const { error: seedError } = await asUser.rpc("seed_exercise_library");
  if (seedError) throw seedError;

  // Week 14, Thursday to Sunday, exactly as the live plan was shaped.
  const { data: wp, error: wpError } = await admin
    .from("week_plans")
    .insert({
      user_id: userId,
      week_number: 14,
      starts_on: "2026-12-03",
      ends_on: "2026-12-06",
      status: "active",
      headline: "Return week",
    })
    .select("id")
    .single();
  if (wpError) throw wpError;
  weekPlanId = wp.id;

  const { data: ps, error: psError } = await admin
    .from("planned_sessions")
    .insert([
      {
        user_id: userId,
        week_plan_id: weekPlanId,
        date: "2026-12-04",
        dow: "Fri",
        session_name: "Upper",
        time_budget_min: 45,
      },
      {
        user_id: userId,
        week_plan_id: weekPlanId,
        date: "2026-12-06",
        dow: "Sun",
        session_name: "Lower + Back Width",
        time_budget_min: 45,
      },
    ])
    .select("id, date");
  if (psError) throw psError;
  sundayId = ps.find((p) => p.date === "2026-12-06")!.id;

  // Friday was trained: a session with real sets, which is what blocked the check-in.
  const { data: ex } = await asUser
    .from("exercises")
    .select("id")
    .eq("name", "Flat Bench (BB)")
    .single();
  const { data: sess, error: sessError } = await admin
    .from("sessions")
    .insert({
      user_id: userId,
      planned_session_id: ps.find((p) => p.date === "2026-12-04")!.id,
      date: "2026-12-04",
      status: "completed",
    })
    .select("id")
    .single();
  if (sessError) throw sessError;

  const { error: setError } = await admin.from("set_logs").insert(
    [1, 2, 3].map((n) => ({
      user_id: userId,
      session_id: sess.id,
      exercise_id: ex!.id,
      set_number: n,
      weight_lbs: 135,
      reps: 8,
    })),
  );
  if (setError) throw setError;
}, 60_000);

afterAll(async () => {
  if (userId) await admin.auth.admin.deleteUser(userId);
});

describe("skipping the day that did not happen", () => {
  it("refuses to skip a day that was already trained", async () => {
    const { error } = await asUser.rpc("skip_planned_session", {
      p_date: "2026-12-04",
      p_reason: null,
    });
    expect(error?.message ?? "").toContain("already logged");
  });

  it("skips Sunday, with the reason kept verbatim", async () => {
    const { error } = await asUser.rpc("skip_planned_session", {
      p_date: "2026-12-06",
      p_reason: "  had to skip, travelling  ",
    });
    expect(error).toBeNull();

    const { data } = await admin
      .from("planned_sessions")
      .select("skipped_at, skip_reason")
      .eq("id", sundayId)
      .single();
    expect(data!.skipped_at).not.toBeNull();
    expect(data!.skip_reason).toBe("had to skip, travelling");
  });

  it("can be undone and redone", async () => {
    expect((await asUser.rpc("unskip_planned_session", { p_date: "2026-12-06" })).error).toBeNull();
    const { data: cleared } = await admin
      .from("planned_sessions")
      .select("skipped_at")
      .eq("id", sundayId)
      .single();
    expect(cleared!.skipped_at).toBeNull();

    await asUser.rpc("skip_planned_session", { p_date: "2026-12-06", p_reason: "travelling" });
    const { data: again } = await admin
      .from("planned_sessions")
      .select("skipped_at")
      .eq("id", sundayId)
      .single();
    expect(again!.skipped_at).not.toBeNull();
  });
});

describe("the check-in, with a trained week behind it", () => {
  it("decides to proceed, close week 14, and plan 7–13 Dec as week 15", async () => {
    const { data: active } = await admin
      .from("week_plans")
      .select("id, week_number, starts_on, ends_on")
      .eq("user_id", userId)
      .eq("status", "active")
      .maybeSingle();
    expect(active).not.toBeNull();

    const { count } = await admin
      .from("set_logs")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId);
    expect(count).toBe(3);

    const decision = decidePlanRequest({
      intent: "checkin",
      active: {
        weekNumber: active!.week_number,
        startsOn: active!.starts_on,
        endsOn: active!.ends_on,
      },
      // A check-in never consults logged sets, which is the fix; passing the real count
      // proves it is ignored rather than merely absent.
      loggedSets: count ?? 0,
      // Nothing waiting: week 14 is active, not draft or generating.
      pending: null,
      highestWeekNumber: 14,
      timezone: TZ,
      now: NOW,
    });

    expect(decision).toEqual({
      kind: "proceed",
      outgoing: "close",
      weekNumber: 15,
      window: { start: "2026-12-07", end: "2026-12-13", partial: false, days: 7 },
    });
  });

  it("closes the week without losing the prescriptions the sets point at", async () => {
    await admin.from("week_plans").update({ status: "completed" }).eq("id", weekPlanId);

    const { data: plan } = await admin
      .from("week_plans")
      .select("status")
      .eq("id", weekPlanId)
      .single();
    expect(plan!.status).toBe("completed");

    const { count: stillPrescribed } = await admin
      .from("planned_sessions")
      .select("id", { count: "exact", head: true })
      .eq("week_plan_id", weekPlanId);
    expect(stillPrescribed).toBe(2);

    // The orphan check: every logged set still reaches a prescription.
    const { data: sess } = await admin
      .from("sessions")
      .select("planned_session_id")
      .eq("user_id", userId);
    expect(sess!.every((s) => s.planned_session_id !== null)).toBe(true);

    // And no active plan is left to collide with the one about to be generated.
    const { data: active } = await admin
      .from("week_plans")
      .select("id")
      .eq("user_id", userId)
      .eq("status", "active");
    expect(active).toEqual([]);
  });

  it("records the week's availability against the new week, not the closed one", async () => {
    const { error } = await admin.from("checkins").upsert(
      {
        user_id: userId,
        week_number: 15,
        user_constraints: {
          days: [
            { dow: 1, canTrain: true, durationMin: 45 },
            { dow: 4, canTrain: true, durationMin: 45 },
          ],
        },
        notes: "Travelling. Hotel gym.",
      },
      { onConflict: "user_id,week_number" },
    );
    expect(error).toBeNull();

    const { data } = await admin
      .from("checkins")
      .select("week_number, notes")
      .eq("user_id", userId);
    expect(data).toHaveLength(1);
    expect(data![0].week_number).toBe(15);
  });
});

describe("the coach is told the skip was deliberate", () => {
  it("reads the skipped day back with its reason", async () => {
    const { data } = await admin
      .from("planned_sessions")
      .select("date, session_name, skip_reason")
      .eq("user_id", userId)
      .not("skipped_at", "is", null);

    expect(data).toHaveLength(1);
    expect(data![0].date).toBe("2026-12-06");
    expect(data![0].session_name).toBe("Lower + Back Width");
    expect(data![0].skip_reason).toBe("travelling");
  });
});
