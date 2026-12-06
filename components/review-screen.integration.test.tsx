/**
 * Renders the real Review screen against the live database and asserts what it says.
 *
 * This exists because of a repeated lesson in this project: reading the source does not
 * reveal what a screen will show, and generating output from real data has caught four
 * structural bugs that source review did not. The strength cards are the most data-shaped
 * part of the page — they pick a representative lift, a baseline and a series — so they
 * are the part most able to look correct in source and read as nonsense on screen.
 *
 * Excluded from `npm test`; run with `npm run test:integration`.
 */

import { renderToStaticMarkup } from "react-dom/server";
import React from "react";
import { createClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";

import { assembleCoachContext } from "@/lib/coach/assemble";
import { summariseMuscleGroups, type MuscleGroupSummary } from "@/lib/coach/muscle-balance";
import { deriveConsistency, performedSessionGroups } from "@/lib/lift/review";
import { groupFrequency } from "@/lib/coach/principles";
import { ReviewScreen } from "@/components/review-screen";

function env() {
  const out: Record<string, string> = {};
  for (const line of readFileSync(".env.local", "utf8").split("\n")) {
    const m = /^([A-Z_]+)=(.*)$/.exec(line.trim());
    if (m) out[m[1]] = m[2];
  }
  return out;
}

const TODAY = "2026-12-06";
let html = "";
let text: string[] = [];
let groups: MuscleGroupSummary[] = [];
let performed: ReturnType<typeof performedSessionGroups> = [];
let availableGroups: string[] = [];
/** Just the open detail panel, so assertions about it are not fooled by the rest. */
let panel = "";

beforeAll(async () => {
  const e = env();
  const db = createClient(e.NEXT_PUBLIC_SUPABASE_URL, e.SUPABASE_SERVICE_ROLE_KEY);
  const userId = "7e450fac-ac37-4b2e-b271-ca3afc6ae63f";

  const ctx = await assembleCoachContext(db, { userId, today: TODAY, currentWeek: 1 });
  const { data: exRows } = await db
    .from("exercises")
    .select("id, name, muscle_group, preference")
    .eq("user_id", userId);

  const exercises = (exRows ?? []).map((r) => ({
    id: r.id as string,
    name: r.name as string,
    muscleGroup: r.muscle_group as string,
    preference: r.preference as string,
  }));
  availableGroups = [...new Set(exercises.map((e) => e.muscleGroup))];
  performed = performedSessionGroups({
    history: ctx.exerciseSessions,
    groupById: new Map(exercises.map((e) => [e.id, e.muscleGroup])),
    since: "2026-11-08",
  });

  groups = summariseMuscleGroups({
    exercises,
    history: ctx.exerciseSessions,
    progression: ctx.progression,
    today: TODAY,
    windowWeeks: 4,
  });

  const { data: sessRows } = await db
    .from("sessions")
    .select("date, data_quality, active_ms")
    .eq("user_id", userId)
    .eq("status", "completed")
    .order("date");

  const consistency = deriveConsistency({
    sessions: (sessRows ?? []).map((r) => ({
      date: r.date as string,
      attendanceOnly: r.data_quality === "attendance_only",
    })),
    plannedByWeek: {},
    today: TODAY,
  });

  html = renderToStaticMarkup(
    React.createElement(ReviewScreen, {
      notes: [
        { section: "strength", q: "Q1", verdict: "VERDICTSTRENGTH", detail: "" },
        { section: "composition", q: "Q2", verdict: "VERDICTCOMPOSITION", detail: "" },
        { section: "consistency", q: "Q3", verdict: "VERDICTCONSISTENCY", detail: "" },
        { section: "nutrition", q: "Q4", verdict: "VERDICTNUTRITION", detail: "" },
      ],
      groups,
      neglected: ["NEGLECTCALLOUT — Core has never been logged."],
      frequency: groupFrequency({ performed, weeks: 4, availableGroups }),
      consistency,
      medianSessionMin: ctx.observed.medianSessionMin,
      overBudget: 0,
      recentDurations: 0,
      weights: [],
      bodyFat: [],
      nutrition: { proteinTarget: 190, calorieTarget: 2400 },
    }),
  );

  text = html
    .replace(/<svg[\s\S]*?<\/svg>/g, "SPARK")
    .replace(/<[^>]+>/g, "\n")
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean);

  // The detail panel only. The frequency bars now print every muscle group's name, so
  // searching the whole document for a group name no longer means "this group is open" —
  // which is exactly how one assertion below started passing for the wrong reason.
  const panelStart = html.indexOf("border border-sage bg-card p-2.5");
  const panelEnd = html.indexOf("Sessions a week, against target");
  panel = panelStart >= 0 && panelEnd > panelStart ? html.slice(panelStart, panelEnd) : "";

  // Printed so a human can read what the screen actually says, which is the half of this
  // that no assertion covers.
  console.log("\n===== Review, as rendered from live data =====\n" + text.join("\n"));
});

describe("the three strength cards", () => {
  // The change that prompted all this: a card headed "Back + Arms" showing "140 lb" left
  // the user guessing which movement that number belonged to.
  it("names the lift each card is reporting", () => {
    expect(text).toContain("Wide Grip Lat Pulldown");
    expect(html).toContain("Back + Arms");
    expect(html).toContain("Chest + Shoulders");
    expect(html).toContain("Legs + Core");
  });

  it("drops the equipment qualifier, which is not part of the lift's name", () => {
    expect(html).toContain("Incline Bench");
    expect(html).not.toContain("Incline Bench (BB)");
  });

  it("draws a sparkline per card rather than printing a set count", () => {
    expect((html.match(/polyline/g) ?? []).length).toBeGreaterThanOrEqual(3);
    // The metrics that were removed. "stalest" is the one called out by name.
    expect(html).not.toMatch(/stalest/);
  });
});

describe("frequency against target", () => {
  it("is drawn as bars, not printed as sentences", () => {
    expect(html).toContain("Sessions a week, against target");
    // The phrasing the written findings use. One or the other, never both.
    expect(html).not.toMatch(/averaged .* against a target of/);
  });

  // It is the app's target, the same for everyone, so calling it the user's implied they
  // had set it.
  it("does not call the targets the user's own principles", () => {
    expect(html).not.toMatch(/your principles/i);
  });

  it("marks the target on every track and counts how many are met", () => {
    const rows = groupFrequency({ performed, weeks: 4, availableGroups });
    expect(rows.length).toBeGreaterThan(0);
    expect(html).toContain(`${rows.filter((r) => r.met).length}/${rows.length} on target`);
    expect((html.match(/left:70%|left: ?70%/g) ?? []).length).toBe(rows.length);
  });
});

describe("the section order and the folded callouts", () => {
  it("leads with outcomes and follows with behaviours", () => {
    const out = text.findIndex((t) => t.startsWith("Outcomes"));
    const beh = text.findIndex((t) => t.startsWith("Behaviours"));
    expect(out).toBeGreaterThanOrEqual(0);
    expect(beh).toBeGreaterThan(out);
  });

  it("orders the four sections strength, composition, consistency, nutrition", () => {
    const at = [
      "Am I getting stronger",
      "Am I building the right composition?",
      "Am I consistent in the gym?",
      "Am I consistent outside it?",
    ].map((t) => text.findIndex((x) => x.startsWith(t)));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });

  it("shows weight and body fat side by side, in one row", () => {
    expect(html).toContain("grid grid-cols-2");
    const w = html.indexOf(">Weight<");
    const f = html.indexOf(">Body fat<");
    expect(w).toBeGreaterThan(0);
    expect(f).toBeGreaterThan(w);
    // Nothing between them but the end of one card and the start of the next.
    expect(html.slice(w, f)).not.toContain("<section");
  });

  // The neglect callout was its own block above the verdict; it is a recommendation, so
  // it belongs inside it.
  it("folds the neglect callout into the verdict rather than stacking it", () => {
    const callout = text.findIndex((t) => t.startsWith("NEGLECTCALLOUT"));
    const verdict = text.indexOf("VERDICTSTRENGTH");
    expect(callout).toBeGreaterThan(verdict);
  });

  // Cards only — the detail panel renders one column at a time, so asserting every
  // group's sentence would be asserting against markup that is deliberately absent.
  it("shows where each card's lift started, not only where it is", () => {
    const starts = ["145", "115", "230"]; // Lat Pulldown, Incline Bench, Leg Press
    for (const w of starts) expect(html).toContain(`from ${w}`);
  });

  it("colours the delta by direction and never shows a bare zero", () => {
    expect(html).toContain("-5 lb");     // below the first session
    expect(html).toContain("held");      // unchanged
    expect(html).toContain("+40 lb");    // up
    expect(html).toContain("text-moss"); // gain
    expect(html).toContain("text-clay"); // loss
  });

  // The reason the peak is on the page at all. Two of the three cards have a non-positive
  // start-to-now delta while every one of those lifts was rebuilt from a layoff; without
  // the peak and the shape, the screen would report a comeback as a failure.
  it("states the peak in the panel for any open lift below its best", () => {
    expect(panel.length).toBeGreaterThan(0);
    const open = groups.filter(
      (g) =>
        panel.includes(`>${g.group}<`) &&
        g.starred &&
        g.starred.peakWeight !== null &&
        g.starred.latestWeight !== null &&
        g.starred.peakWeight > g.starred.latestWeight,
    );
    for (const g of open) expect(panel).toContain(`best ${g.starred!.peakWeight}`);
  });

  it("says so plainly when an open lift is at its best", () => {
    const atPeak = groups.filter(
      (g) =>
        panel.includes(`>${g.group}<`) &&
        g.starred &&
        g.starred.peakWeight !== null &&
        g.starred.peakWeight === g.starred.latestWeight,
    );
    if (atPeak.length > 0) expect(panel).toContain("your best yet");
  });

  // The peak must reach the card too, as the dashed reference line on the sparkline —
  // it is what stops a dip reading as a failure when there is no room for a sentence.
  it("marks the peak on the sparkline of a lift below its best", () => {
    expect(html).toMatch(/stroke-dasharray/);
  });

  it("never prints a bare zero delta, which reads as missing data", () => {
    expect(html).not.toContain("+0 lb");
    expect(html).toContain("held");
  });
});

describe("the verdicts", () => {
  it("are gone from the top of the page", () => {
    const positions = ["VERDICTSTRENGTH", "VERDICTCOMPOSITION", "VERDICTCONSISTENCY", "VERDICTNUTRITION"]
      .map((v) => text.indexOf(v))
      .filter((i) => i >= 0);
    const firstVerdict = Math.min(...positions);
    const firstCard = text.findIndex((t) => t === "Back + Arms");
    expect(firstCard).toBeGreaterThanOrEqual(0);
    expect(firstVerdict).toBeGreaterThan(firstCard);
  });

  it("appear once each, in section order", () => {
    const at = ["VERDICTSTRENGTH", "VERDICTCOMPOSITION", "VERDICTCONSISTENCY", "VERDICTNUTRITION"].map((v) => {
      expect(html.split(v).length - 1, v).toBe(1);
      return text.indexOf(v);
    });
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });
});
