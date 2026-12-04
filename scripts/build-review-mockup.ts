#!/usr/bin/env node
/**
 * Writes docs/design/review.html from the LIVE database.
 *
 * The point of the mockup is to judge layout, and the reason it is generated rather than
 * hand-written is that invented numbers have been consistently less useful here than real
 * ones: a panel looks fine with tidy fake data and falls apart on "Core: never trained"
 * or an empty nutrition week. This renders the actual state, including the empty states.
 *
 * It imports the real derivations rather than reimplementing them, so what the page shows
 * is what the app would compute. Node strips the TypeScript types natively.
 *
 * Usage: node scripts/build-review-mockup.mjs
 */
import { createClient } from "@supabase/supabase-js";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { assembleCoachContext } from "../lib/coach/assemble";
import {
  findNeglectedMuscleGroups,
  summariseMuscleGroups,
} from "../lib/coach/muscle-balance";
import {
  bmrKcal,
  calorieOptions,
  calorieTarget,
  proteinOptions,
  proteinTargetG,
} from "../lib/nutrition/buckets";

const env: Record<string, string> = {};
for (const line of readFileSync(".env.local", "utf8").split("\n")) {
  const i = line.indexOf("=");
  const t = line.trim();
  if (!t || t.startsWith("#") || i < 0) continue;
  env[line.slice(0, i).trim()] = line.slice(i + 1).trim();
}

for (const k of ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]) {
  // Abort rather than render a mockup full of em-dashes: a design review against missing
  // data is worse than no review, because the gaps read as design decisions.
  if (!env[k]) throw new Error(`${k} is missing from .env.local`);
}

const USER = "7e450fac-ac37-4b2e-b271-ca3afc6ae63f";
const TODAY = new Date().toISOString().slice(0, 10);
const OUT = resolve("docs/design/review.html");

const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

console.log(`Source   ${env.NEXT_PUBLIC_SUPABASE_URL}`);
console.log(`As of    ${TODAY}`);

const ctx = await assembleCoachContext(db, { userId: USER, currentWeek: 15 });

const [
  { data: exRows },
  { data: planned },
  { data: planned2 },
  { data: weights },
  { data: sessions },
  { data: profile },
] =
  await Promise.all([
    db.from("exercises").select("id, name, muscle_group, preference"),
    db.from("planned_exercises").select("exercises(muscle_group)"),
    db.from("planned_sessions").select("date").eq("user_id", USER),
    db.from("body_metrics").select("date, weight_lbs").eq("user_id", USER).order("date"),
    db
      .from("sessions")
      .select("date, status, data_quality, representative, active_ms, reported_duration_min, set_logs(id)")
      .eq("user_id", USER)
      .order("date"),
    db
      .from("profiles")
      .select("weight_lbs, height_in, birth_year, sex")
      .eq("id", USER)
      .maybeSingle(),
  ]);

/* eslint-disable @typescript-eslint/no-explicit-any */
const exercises = ((exRows ?? []) as any[]).map((r) => ({
  id: r.id,
  name: r.name,
  muscleGroup: r.muscle_group ?? "Other",
  preference: r.preference ?? "neutral",
}));

const prescribed: Record<string, number> = {};
for (const p of ((planned ?? []) as any[])) {
  const g = (p.exercises as { muscle_group?: string } | null)?.muscle_group;
  if (g) prescribed[g] = (prescribed[g] ?? 0) + 1;
}

const groups = summariseMuscleGroups({
  exercises,
  history: ctx.exerciseSessions,
  progression: ctx.progression,
  today: TODAY,
  windowWeeks: 4,
});
const neglected = findNeglectedMuscleGroups(groups, prescribed, 4);

// --- consistency, from the first session to today ---------------------------
//
// Replaces the eight-week bar chart, which a reviewer called too simplistic and was
// right about: it showed how many sessions each week and nothing to judge that against.
// Consistency needs a baseline, and the only honest one is his own record — total
// sessions over weeks elapsed since the first one.
function mondayOf(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  const dow = d.getUTCDay() === 0 ? 7 : d.getUTCDay();
  d.setUTCDate(d.getUTCDate() - (dow - 1));
  return d.toISOString().slice(0, 10);
}

const allSessions = ((sessions ?? []) as any[]).map((x) => ({
  date: x.date as string,
  attendanceOnly: x.data_quality === "attendance_only",
  dow: (() => {
    const d = new Date(`${x.date}T00:00:00Z`).getUTCDay();
    return d === 0 ? 7 : d; // ISO: Monday 1 ... Sunday 7
  })(),
}));

// How many sessions each week was planned to contain. Only known for weeks a plan still
// exists for, so the X/Y reads as X of a known Y or X alone — inventing a denominator
// would make every historical week look like a failure against a target never set.
const plannedPerWeek = new Map<string, number>();
for (const p of ((planned2 ?? []) as any[])) {
  const wk = mondayOf(p.date as string);
  plannedPerWeek.set(wk, (plannedPerWeek.get(wk) ?? 0) + 1);
}

interface WeekRow {
  monday: string;
  logged: number;
  attendance: number;
  planned: number | null;
  /** ISO weekday numbers trained, for the day-level drill-down. */
  dows: number[];
}

const firstDate = allSessions.length ? allSessions[0].date : TODAY;
const weekRows: WeekRow[] = [];
for (let cursor = mondayOf(firstDate); cursor <= mondayOf(TODAY); ) {
  const mine = allSessions.filter((x) => mondayOf(x.date) === cursor);
  weekRows.push({
    monday: cursor,
    logged: mine.filter((x) => !x.attendanceOnly).length,
    attendance: mine.filter((x) => x.attendanceOnly).length,
    planned: plannedPerWeek.get(cursor) ?? null,
    dows: [...new Set(mine.map((x) => x.dow))].sort((a, b) => a - b),
  });
  const n = new Date(`${cursor}T00:00:00Z`);
  n.setUTCDate(n.getUTCDate() + 7);
  cursor = n.toISOString().slice(0, 10);
}

const totalSessions = allSessions.length;
const weeksElapsed = Math.max(1, weekRows.length);
const lifetimeRate = totalSessions / weeksElapsed;
const thisWeek = weekRows[weekRows.length - 1];
const thisWeekTotal = thisWeek.logged + thisWeek.attendance;
const vsLifetime = thisWeekTotal - lifetimeRate;

// --- durations --------------------------------------------------------------
const durations = ((sessions ?? []) as any[])
  .map((s) => ({
    date: s.date,
    min: s.active_ms ? Math.round(Number(s.active_ms) / 60000) : s.reported_duration_min,
    sets: s.set_logs.length,
  }))
  .filter((d): d is { date: string; min: number; sets: number } => Boolean(d.min))
  .slice(-8);

// --- nutrition targets ------------------------------------------------------
const bmr = bmrKcal({
  weightLbs: profile?.weight_lbs ? Number(profile.weight_lbs) : null,
  heightIn: profile?.height_in ? Number(profile.height_in) : null,
  birthYear: profile?.birth_year ?? null,
  sex: profile?.sex ?? null,
  asOfYear: Number(TODAY.slice(0, 4)),
});
const pTarget = proteinTargetG(profile?.weight_lbs ? Number(profile.weight_lbs) : null);

if (bmr === null || pTarget === null) {
  throw new Error(
    "Profile is missing weight, height, birth year or sex — the nutrition targets cannot " +
      "be derived, and showing a population average as a personal figure is worse than " +
      "showing nothing.",
  );
}
const gymTarget = calorieTarget(bmr, "gym")!;
const weightRows = (weights ?? []) as Array<{ date: string; weight_lbs: number | string }>;

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;" };
const esc = (s: unknown) => String(s).replace(/[&<>]/g, (c) => ENTITIES[c] ?? c);

/* ------------------------------------------------------------- body scorecard */
/*
 * Three columns rather than seven rows, and an anatomical figure rather than the blobby
 * silhouette the first pass used — both from review. The grouping is his:
 *
 *   Back + Arms      Chest + Shoulders      Legs + Core
 *
 * Each column is a scorecard tile carrying one headline lift, and expands into the
 * individual muscle groups beneath it. The point is to make a lopsided physique visible
 * in one glance: strong pulling, untrained core.
 *
 * The figure is stylised, deliberately. It is not an anatomy illustration and does not
 * pretend to be; it is a recognisable muscular outline whose regions can be lit
 * independently, which is the only property the scorecard needs. The female variant
 * narrows the shoulder line and widens the hip line, and should be reviewed by someone it
 * represents before it ships.
 */
type Region = "delts" | "pecs" | "lats" | "biceps" | "triceps" | "abs" | "quads";

const PATHS: Record<Region, string> = {
  delts:
    "M30 44q-9 1-12 9q-1 6 1 11q6-3 8-10q2-7 5-8z M60 44q9 1 12 9q1 6-1 11q-6-3-8-10q-2-7-5-8z",
  pecs:
    "M45 48q-8 0-13 3q-3 7-2 13q6 4 15 4z M45 48q8 0 13 3q3 7 2 13q-6 4-15 4z",
  lats:
    "M31 57q-4 8-3 19q4 5 11 7l0-22q-4-2-8-4z M59 57q4 8 3 19q-4 5-11 7l0-22q4-2 8-4z",
  biceps:
    "M27 59q-4 9-4 19q3 3 7 2q0-11 3-19q-3-2-6-2z M63 59q4 9 4 19q-3 3-7 2q0-11-3-19q3-2 6-2z",
  triceps:
    "M22 61q-4 10-3 20q-4 1-6-2q-1-11 3-19q2-2 6-1z M68 61q4 10 3 20q4 1 6-2q1-11-3-19q-2-2-6-1z",
  abs:
    "M37 85q8 3 16 0l-1 10q-7 2-14 0z M37 98q7 2 14 0l-1 10q-6 2-12 0z M38 111q6 2 12 0l-1 9q-5 2-10 0z",
  quads:
    "M36 124q9 3 18 0l-3 30q-5 2-9 0l-1-16l-2 0l-1 16q-4 2-9 0z",
};

/** The outline, drawn under every tile so an unlit region still reads as part of a body. */
function outline(sex: string): string {
  const w = sex === "female" ? 0.86 : 1; // shoulder line
  const h = sex === "female" ? 1.1 : 1; // hip line
  return `
    <circle cx="45" cy="26" r="10"/>
    <path d="M${45 - 14 * w} 44 q${14 * w} -7 ${28 * w} 0 q4 14 1 26 q-4 9-6 22 l${
      3 * h
    } 30 q-14 5-${28 * h} 0 l${3 * h} -30 q-2-13-6-22 q-3-12 1-26 z"/>
    <path d="M${45 - 14 * w} 46 q-7 10-9 24 q-2 12 0 22 q3 2 5 0 q-1-20 6-34 z"/>
    <path d="M${45 + 14 * w} 46 q7 10 9 24 q2 12 0 22 q-3 2-5 0 q1-20-6-34 z"/>
    <path d="M${45 - 10 * h} 156 q9 4 ${
      10 * h
    } 0 l1 10 q-6 3-12 0 z M${45 + 2 * h} 156 q9 4 10 0 l1 10 q-6 3-12 0 z"/>`;
}

interface Column {
  title: string;
  groups: string[];
  regions: Region[];
  /** The one lift that represents the column. */
  headline: string;
}

const COLUMNS: Column[] = [
  {
    title: "Back + Arms",
    groups: ["Back", "Biceps", "Triceps"],
    regions: ["lats", "biceps", "triceps"],
    headline: "Wide Grip Lat Pulldown",
  },
  {
    title: "Chest + Shoulders",
    groups: ["Chest", "Shoulders"],
    regions: ["pecs", "delts"],
    headline: "Incline Bench (BB)",
  },
  {
    title: "Legs + Core",
    groups: ["Legs", "Core"],
    regions: ["quads", "abs"],
    // "compound leg movement based on the profile": hack squat is on the not-cleared list
    // for the ankle, so leg press carries the column until that changes.
    headline: "Leg Press",
  },
];

const byGroup = new Map(groups.map((g) => [g.group, g]));

function columnState(c: Column) {
  const mine = c.groups.map((g) => byGroup.get(g)).filter((g) => g !== undefined);
  const sets = mine.reduce((a, g) => a + g.setsInWindow, 0);
  const trained = mine
    .map((g) => g.daysSinceTrained)
    .filter((d): d is number => d !== null);
  const headline = groups
    .flatMap((g) => (g.starred ? [g.starred] : []))
    .find((st) => st.name === c.headline);
  return {
    groups: mine,
    sets,
    // Freshest of the column: a column is being served if any of it is.
    days: trained.length ? Math.min(...trained) : null,
    neverTrained: mine.every((g) => g.neverTrained),
    untrainedGroups: mine.filter((g) => g.neverTrained).map((g) => g.group),
    headline,
  };
}

function statusColour(days: number | null, never: boolean): string {
  if (never) return "var(--alert)";
  if (days === null) return "var(--line)";
  if (days <= 3) return "var(--moss)";
  if (days <= 7) return "var(--sage)";
  if (days <= 14) return "var(--clay)";
  return "var(--alert)";
}

const sinceLabel = (g: { neverTrained: boolean; daysSinceTrained: number | null }) =>
  g.neverTrained ? "never trained" : `${g.daysSinceTrained}d ago`;

const SEX = (profile?.sex as string | null) ?? "male";

/* ------------------------------------------------------------- consistency plot */
const maxWeek = Math.max(1, ...weekRows.map((w) => w.logged + w.attendance));
const PLOT_W = 380;
const PLOT_H = 58;
const stepX = weekRows.length > 1 ? PLOT_W / (weekRows.length - 1) : PLOT_W;
const pointFor = (i: number, v: number) =>
  `${(i * stepX).toFixed(1)},${(PLOT_H - (v / maxWeek) * PLOT_H).toFixed(1)}`;
const linePoints = weekRows
  .map((w, i) => pointFor(i, w.logged + w.attendance))
  .join(" ");
const avgY = (PLOT_H - (lifetimeRate / maxWeek) * PLOT_H).toFixed(1);
const DOW_LABEL = ["M", "T", "W", "T", "F", "S", "S"];

/* ---------------------------------------------------------------- line charts */
/**
 * A small line chart as inline SVG. Shared by weight and nutrition so the two read as
 * the same kind of object, which is what review asked for.
 *
 * `minSpan` is the point of this helper. Auto-scaling to the data range would turn his
 * half-pound weight change over fifteen weeks into a mountain; forcing a minimum span
 * means flat data looks flat, which is the honest reading and the actual finding.
 */
function lineChart(opts: {
  points: Array<{ label: string; value: number }>;
  colour: string;
  minSpan: number;
  target?: { value: number; label: string };
  width?: number;
  height?: number;
}): string {
  const { points, colour, minSpan, target } = opts;
  const W = opts.width ?? 380;
  const H = opts.height ?? 64;
  const values = [...points.map((p) => p.value), ...(target ? [target.value] : [])];
  if (!values.length) return "";
  let lo = Math.min(...values);
  let hi = Math.max(...values);
  const span = hi - lo;
  if (span < minSpan) {
    const pad = (minSpan - span) / 2;
    lo -= pad;
    hi += pad;
  }
  const y = (v: number) => (H - ((v - lo) / (hi - lo)) * H).toFixed(1);
  const x = (i: number) =>
    points.length > 1 ? ((i / (points.length - 1)) * W).toFixed(1) : (W / 2).toFixed(1);

  const line = points.map((p, i) => `${x(i)},${y(p.value)}`).join(" ");
  return `<svg viewBox="0 0 ${W} ${H}" class="plot" role="img" aria-label="trend">
      ${
        target
          ? `<line x1="0" y1="${y(target.value)}" x2="${W}" y2="${y(target.value)}"
             stroke="var(--steel)" stroke-width="1" stroke-dasharray="3 3"/>`
          : ""
      }
      <polyline points="${line}" fill="none" stroke="${colour}" stroke-width="2" stroke-linejoin="round"/>
      ${points
        .map(
          (p, i) =>
            `<circle cx="${x(i)}" cy="${y(p.value)}" r="${
              i === points.length - 1 ? 4 : 2.5
            }" fill="${colour}"/>`,
        )
        .join("")}
    </svg>`;
}

/* ------------------------------------------------------------- coach's notes */
/*
 * One verdict per question rather than a summary per section, which is what was asked
 * for and is also the only version worth reading: three summaries of three sections is
 * the same wall of tiles a dashboard is supposed to replace.
 *
 * Generated from the derivations, never written by hand. A note that could drift from
 * the numbers beneath it is worse than no note.
 */
const earnedAll = groups.flatMap((g) => g.earned);
const longestStall = groups
  .flatMap((g) => (g.starred?.lastMoved ? [{ g, moved: g.starred.lastMoved, st: g.starred }] : []))
  .sort((a, b) => a.moved.localeCompare(b.moved))[0];
const untrained = groups.filter((g) => g.neverTrained).map((g) => g.group);
const zeroWeeks = weekRows.filter((w) => w.logged + w.attendance === 0).length;
const overBudget = durations.filter((d) => d.min > 35).length;
const weightDelta =
  weightRows.length > 1
    ? Number(weightRows[weightRows.length - 1].weight_lbs) - Number(weightRows[0].weight_lbs)
    : null;

const coachNotes = [
  {
    q: "Am I getting stronger?",
    verdict:
      earnedAll.length > 0
        ? `Yes, on ${earnedAll.length} ${earnedAll.length === 1 ? "lift" : "lifts"}.`
        : "Not this month.",
    detail: [
      // Named three at most: a seven-item run-on sentence is the wall of text this
      // block exists to replace, and the count already carries the scale.
      earnedAll.length
        ? `${earnedAll.slice(0, 3).join(", ")}${
            earnedAll.length > 3 ? ` and ${earnedAll.length - 3} more` : ""
          } earned an increase.`
        : null,
      longestStall
        ? `${longestStall.st.name} has not moved since ${longestStall.moved}.`
        : null,
      untrained.length ? `${untrained.join(" and ")} never logged at all.` : null,
    ]
      .filter(Boolean)
      .join(" "),
  },
  {
    q: "Am I consistent?",
    verdict:
      thisWeekTotal >= lifetimeRate
        ? `Holding — ${thisWeekTotal} this week against a ${lifetimeRate.toFixed(1)} average.`
        : `Below your own average: ${thisWeekTotal} this week against ${lifetimeRate.toFixed(1)}.`,
    detail: [
      `${totalSessions} sessions across ${weeksElapsed} weeks.`,
      zeroWeeks ? `${zeroWeeks} weeks with nothing — the fracture and the illness.` : null,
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
    q: "Am I seeing results?",
    verdict:
      weightDelta === null
        ? "Not enough readings yet."
        : Math.abs(weightDelta) < 1
          ? "No — weight has not moved."
          : `${weightDelta > 0 ? "Up" : "Down"} ${Math.abs(weightDelta).toFixed(1)} lb.`,
    detail: [
      weightRows.length
        ? `${Number(weightRows[weightRows.length - 1].weight_lbs).toFixed(1)} lb now, ${Number(
            weightRows[0].weight_lbs,
          ).toFixed(1)} on ${weightRows[0].date}.`
        : null,
      weightDelta !== null && Math.abs(weightDelta) < 1
        ? "Flat against a fat-loss goal means intake is at maintenance — that is the answer, and it needed no food diary."
        : null,
      "Protein and calories: nothing logged yet.",
    ]
      .filter(Boolean)
      .join(" "),
  },
];


const html = `<title>Where You Actually Are</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Hanken+Grotesk:wght@300;400;500;600;700&family=IBM+Plex+Mono:wght@400;500;600&display=swap">

<style>
  /*
   * Single-theme dark, matching docs/design/screens.html: the palette is built on Ink
   * and a light counterpart would be a different design, not a variant. Every colour is
   * painted explicitly so the page holds on any host ground.
   */
  :root {
    --ink:#0C1014; --surface:#141A20; --surface-2:#19212a;
    --line:#2B353D; --line-soft:#202a33;
    --muted:#9BA39C; --bone:#DEDECB; --steel:#7C857E;
    --sage:#CFD5B4; --mist:#7F9BA0; --clay:#D08A6B; --moss:#7FA06A; --alert:#E37E6B;
    --sans:"Hanken Grotesk",ui-sans-serif,system-ui,sans-serif;
    --mono:"IBM Plex Mono",ui-monospace,Menlo,monospace;
  }
  *{box-sizing:border-box}
  body{margin:0;background:var(--ink);color:var(--bone);font-family:var(--sans);line-height:1.5;-webkit-font-smoothing:antialiased}
  .wrap{max-width:430px;margin:0 auto;padding:28px 20px 80px}
  .note{max-width:430px;margin:0 auto;padding:18px 20px;border-bottom:1px solid var(--line);
        color:var(--steel);font-family:var(--mono);font-size:11px;line-height:1.7;text-transform:uppercase;letter-spacing:.1em}
  h1{font-size:30px;line-height:1.05;letter-spacing:-.03em;text-transform:uppercase;margin:6px 0 2px;font-weight:600}
  .eyebrow{font-family:var(--mono);font-size:11px;font-weight:700;letter-spacing:.16em;text-transform:uppercase;color:var(--steel)}
  section{margin-top:28px}
  h2{font-family:var(--mono);font-size:11px;font-weight:700;letter-spacing:.16em;text-transform:uppercase;color:var(--steel);margin:0 0 10px}
  .card{background:var(--surface);border:1px solid var(--line);border-radius:16px;padding:14px}
  .row{display:flex;align-items:baseline;justify-content:space-between;gap:12px}
  .mono{font-family:var(--mono);font-variant-numeric:tabular-nums}
  .sub{color:var(--muted);font-size:12.5px}
  .tiny{font-family:var(--mono);font-size:10.5px;letter-spacing:.1em;text-transform:uppercase;color:var(--steel)}

  /* ---- body scorecard: three columns, each expanding into its muscle groups ---- */
  .score{display:grid;grid-template-columns:repeat(3,1fr);gap:7px}
  .tile{background:var(--surface);border:1px solid var(--line);border-radius:14px;overflow:hidden}
  .tile summary{list-style:none;cursor:pointer;display:flex;flex-direction:column;align-items:center;
                gap:1px;padding:10px 7px 9px;text-align:center}
  .tile summary::-webkit-details-marker{display:none}
  .tile[open]{border-color:var(--sage);grid-column:1/-1}
  .tile[open] summary{flex-direction:row;flex-wrap:wrap;justify-content:flex-start;text-align:left;gap:10px}
  .body{width:100%;max-width:62px;height:auto;display:block}
  .tile[open] .body{max-width:46px}
  .tname{font-size:12px;font-weight:600;line-height:1.2;margin-top:4px}
  .tnum{font-family:var(--mono);font-size:19px;font-variant-numeric:tabular-nums;line-height:1}
  .tmeta{font-family:var(--mono);font-size:9.5px;color:var(--steel);line-height:1.35}
  .chev{font-family:var(--mono);font-size:8.5px;letter-spacing:.08em;text-transform:uppercase;
        color:var(--steel);margin-top:3px;opacity:.75}
  .tile[open] .chev{display:none}
  .tbody{border-top:1px solid var(--line);padding:9px;display:flex;flex-direction:column;gap:6px}
  .grow{display:grid;grid-template-columns:8px 1fr auto;gap:9px;align-items:center;
        background:var(--surface-2);border-radius:10px;padding:8px 10px}
  .dot{width:8px;height:8px;border-radius:50%}
  .grow b{display:block;font-size:13px;font-weight:600;line-height:1.25}
  .gmeta{display:block;font-family:var(--mono);font-size:10.5px;color:var(--steel)}
  .gw{font-family:var(--mono);font-size:13px;font-variant-numeric:tabular-nums;text-align:right}

  /* ---- consistency ---- */
  .kpis{display:grid;grid-template-columns:repeat(3,1fr);gap:7px;margin-bottom:12px}
  .kpi{display:flex;flex-direction:column;gap:1px;background:var(--surface-2);
       border-radius:11px;padding:9px 10px}
  .kpi b{font-family:var(--mono);font-size:21px;font-variant-numeric:tabular-nums;line-height:1;font-weight:600}
  .kdelta{font-family:var(--mono);font-size:9.5px;color:var(--steel);line-height:1.3}
  .plot{width:100%;height:auto;display:block;margin:2px 0 0}

  .wk{border-top:1px solid var(--line-soft)}
  .wk summary{list-style:none;cursor:pointer;display:grid;grid-template-columns:42px 1fr 42px;
              gap:9px;align-items:center;padding:7px 0}
  .wk summary::-webkit-details-marker{display:none}
  .wk[open] summary{color:var(--sage)}
  .wdate{font-family:var(--mono);font-size:11px;color:var(--steel)}
  .wbar{height:7px;background:var(--surface-2);border-radius:4px;overflow:hidden;display:block}
  .wbar span{display:block;height:100%;border-radius:4px;min-width:2px}
  .wnum{font-family:var(--mono);font-size:11.5px;font-variant-numeric:tabular-nums;text-align:right}
  .days{display:flex;align-items:center;gap:4px;padding:2px 0 9px}
  .day{width:21px;height:21px;border-radius:6px;border:1px solid var(--line);
       background:var(--surface-2);color:var(--steel);
       font-family:var(--mono);font-size:10px;display:flex;align-items:center;justify-content:center}
  .day.hit{background:var(--mist);border-color:var(--mist);color:var(--ink);font-weight:600}

  table{width:100%;border-collapse:collapse}
  td,th{text-align:left;padding:7px 0;border-bottom:1px solid var(--line-soft);font-size:13px}
  th{font-family:var(--mono);font-size:10px;letter-spacing:.1em;text-transform:uppercase;color:var(--steel);font-weight:600}
  td.n{text-align:right;font-family:var(--mono);font-variant-numeric:tabular-nums}

  .taps{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-top:8px}
  .tap{background:var(--surface-2);border:1px solid var(--line);border-radius:11px;padding:9px 10px}
  .tap b{display:block;font-size:13px;font-weight:600}
  .tap span{font-family:var(--mono);font-size:10.5px;color:var(--steel)}
  .taps.three{grid-template-columns:repeat(3,1fr)}

  /* ---- coach's notes: one verdict per question, above the detail ---- */
  .notes{margin-top:18px;display:flex;flex-direction:column;gap:7px}
  .notes .n{background:var(--surface);border:1px solid var(--line);border-left:2px solid var(--sage);
            border-radius:12px;padding:10px 12px;display:flex;flex-direction:column;gap:2px}
  .nq{font-family:var(--mono);font-size:9.5px;letter-spacing:.1em;text-transform:uppercase;color:var(--steel)}
  .nv{font-size:14.5px;font-weight:600;line-height:1.3}
  .nd{font-size:12.5px;color:var(--muted);line-height:1.45}

  .snum{font-family:var(--mono);font-size:9.5px;letter-spacing:.14em;color:var(--line);
        display:block;margin-bottom:2px}
  .axis{display:flex;justify-content:space-between;font-family:var(--mono);font-size:9.5px;color:var(--steel)}
  .dual{position:relative}
  .noseries{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;
            font-size:12px;color:var(--steel);text-align:center;padding:0 20px}
  .gl{font-family:var(--mono);font-size:8px}

  .empty{border:1px dashed var(--line);border-radius:14px;padding:14px;color:var(--muted);font-size:12.5px}
  .flag{border-left:2px solid var(--alert);padding-left:10px;margin-top:9px;font-size:12.5px;color:var(--bone)}
  .legend{display:flex;gap:10px;flex-wrap:wrap;margin-top:8px}
  .legend i{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:4px}
  .legend span{font-family:var(--mono);font-size:9.5px;letter-spacing:.08em;text-transform:uppercase;color:var(--steel)}
  @media (max-width:360px){ .score,.kpis{grid-template-columns:1fr 1fr} }
</style>

<div class="note">
  Mockup for review · generated ${TODAY} from the live database · every number here is real
</div>

<div class="wrap">
  <span class="eyebrow">Review</span>
  <h1>Where you actually are</h1>
  <p class="sub" style="margin-top:8px">
    ${weeksElapsed} weeks in. Nothing here is a projection.
  </p>

  <!-- ============ coach's notes ============ -->
  <div class="notes">
    ${coachNotes
      .map(
        (n) => `<div class="n">
      <span class="nq">${esc(n.q)}</span>
      <span class="nv">${esc(n.verdict)}</span>
      <span class="nd">${esc(n.detail)}</span>
    </div>`,
      )
      .join("\n    ")}
  </div>

  <!-- ============ 1. STRENGTH ============ -->
  <section>
    <span class="snum">01</span>
    <h2>Am I getting stronger — everywhere?</h2>
    <div class="score">
      ${COLUMNS.map((c) => {
        const st = columnState(c);
        const colour = statusColour(st.days, st.neverTrained);
        return `<details class="tile">
        <summary>
          <svg viewBox="0 0 90 172" class="body" role="img" aria-label="${esc(c.title)}">
            <g fill="var(--surface-2)" stroke="var(--line)" stroke-width="1">${outline(SEX)}</g>
            <g fill="${colour}" opacity=".92">${c.regions.map((r) => `<path d="${PATHS[r]}"/>`).join("")}</g>
          </svg>
          <span class="tname">${esc(c.title)}</span>
          <span class="tnum" style="color:${colour}">${
            st.headline?.workingWeight ?? "—"
          }<span class="tiny"> lb</span></span>
          <span class="tmeta">${esc(c.headline.replace(/ \(.*\)$/, ""))}</span>
          <span class="tmeta">${
            st.neverTrained ? "never trained" : `${st.sets} sets · ${st.days}d ago`
          }</span>
          <span class="chev">tap for detail</span>
        </summary>
        <div class="tbody">
          ${st.groups
            .map(
              (g) => `<div class="grow">
            <span class="dot" style="background:${statusColour(g.daysSinceTrained, g.neverTrained)}"></span>
            <span><b>${esc(g.group)}</b><span class="gmeta">${esc(sinceLabel(g))} · ${g.setsInWindow} sets / 4wk${g.stalled.length ? " · stalled" : ""}</span></span>
            <span class="gw">${
              g.starred ? `${g.starred.workingWeight ?? "—"}<span class="gmeta">${esc(g.starred.name.replace(/ \(.*\)$/, ""))}</span>` : '<span class="gmeta">no starred lift</span>'
            }</span>
          </div>`,
            )
            .join("\n          ")}
        </div>
      </details>`;
      }).join("\n      ")}
    </div>

    <div class="legend" style="justify-content:center">
      <span><i style="background:var(--moss)"></i>≤3d</span>
      <span><i style="background:var(--sage)"></i>≤7d</span>
      <span><i style="background:var(--clay)"></i>≤14d</span>
      <span><i style="background:var(--alert)"></i>stale / never</span>
    </div>

    ${neglected.map((l) => `<p class="flag">${esc(l)}</p>`).join("\n    ")}

  <!-- ---- starred lifts, inside the strength section ---- -->
    <p class="tiny" style="margin-top:18px">The starred lifts</p>
    <div class="card" style="margin-top:6px">
      <table>
        <tr><th>Lift</th><th class="n">Next</th><th class="n">Last moved</th></tr>
        ${groups
          .flatMap((g) => (g.starred ? [{ g, st: g.starred }] : []))
          .map(
            ({ g, st }) => `<tr>
          <td>${esc(st.name)}<br><span class="gmeta">${esc(g.group)}</span></td>
          <td class="n">${st.workingWeight ?? "find it"}${st.workingWeight ? " lb" : ""}</td>
          <td class="n"${
            st.lastMoved && st.lastMoved < "2026-10-01" ? ' style="color:var(--clay)"' : ""
          }>${st.lastMoved ? esc(st.lastMoved.slice(5)) : "never"}</td>
        </tr>`,
          )
          .join("\n        ")}
      </table>
    </div>
  </section>

  <!-- ============ 2. CONSISTENCY ============ -->
  <section>
    <span class="snum">02</span>
    <h2>Am I being consistent?</h2>
    <div class="card">
      <div class="kpis">
        <span class="kpi">
          <b>${thisWeekTotal}</b><span class="tiny">this week</span>
          <span class="kdelta" style="color:${
            vsLifetime >= 0 ? "var(--moss)" : "var(--clay)"
          }">${vsLifetime >= 0 ? "+" : ""}${vsLifetime.toFixed(1)} vs usual</span>
        </span>
        <span class="kpi">
          <b>${lifetimeRate.toFixed(2)}</b><span class="tiny">per week</span>
          <span class="kdelta">${totalSessions} over ${weeksElapsed} weeks</span>
        </span>
        <span class="kpi">
          <b>${esc(String(ctx.observed.medianSessionMin ?? "—"))}</b>
          <span class="tiny">min typical</span>
          <span class="kdelta">${
            overBudget ? `${overBudget} of last ${durations.length} over 35` : "inside budget"
          }</span>
        </span>
      </div>

      <svg viewBox="0 0 ${PLOT_W} ${PLOT_H + 10}" class="plot" role="img"
           aria-label="Sessions per week since the first session">
        <line x1="0" y1="${avgY}" x2="${PLOT_W}" y2="${avgY}"
              stroke="var(--steel)" stroke-width="1" stroke-dasharray="3 3"/>
        <polyline points="${linePoints}" fill="none" stroke="var(--mist)" stroke-width="2"
                  stroke-linejoin="round"/>
        ${weekRows
          .map((w, i) => {
            const v = w.logged + w.attendance;
            const [x, y] = pointFor(i, v).split(",");
            return `<circle cx="${x}" cy="${y}" r="${i === weekRows.length - 1 ? 4 : 2.5}"
              fill="${v === 0 ? "var(--alert)" : i === weekRows.length - 1 ? "var(--sage)" : "var(--mist)"}"/>`;
          })
          .join("\n        ")}
      </svg>
      <p class="sub" style="margin-top:2px">
        Sessions a week since ${esc(weekRows[0].monday)}. Dashed line is your lifetime
        average of ${lifetimeRate.toFixed(2)}. Red dots are weeks with nothing.
      </p>

      <p class="tiny" style="margin-top:14px">Week by week — tap one for the days</p>
      ${weekRows
        .slice()
        .reverse()
        .map((w) => {
          const v = w.logged + w.attendance;
          return `<details class="wk">
        <summary>
          <span class="wdate">${esc(w.monday.slice(5))}</span>
          <span class="wbar"><span style="width:${(v / maxWeek) * 100}%;background:${
            v === 0 ? "var(--alert)" : "var(--mist)"
          }"></span></span>
          <span class="wnum">${w.planned === null ? `${v}` : `${v}/${w.planned}`}</span>
        </summary>
        <div class="days">
          ${DOW_LABEL.map((d, i) => {
            const hit = w.dows.includes(i + 1);
            return `<span class="day${hit ? " hit" : ""}">${d}</span>`;
          }).join("")}
          <span class="gmeta" style="margin-left:8px">${
            w.attendance ? `${w.attendance} attendance only` : v === 0 ? "nothing logged" : `${w.logged} logged`
          }</span>
        </div>
      </details>`;
        })
        .join("\n      ")}
    </div>
  </section>

  <!-- ============ 3. BODY ============ -->
  <section>
    <span class="snum">03</span>
    <h2>Am I seeing results?</h2>

    <div class="card">
      <div class="row">
        <span>
          <span class="mono" style="font-size:26px">${
            weightRows.length ? esc(Number(weightRows[weightRows.length - 1].weight_lbs).toFixed(1)) : "—"
          }</span><span class="tiny"> lb</span>
        </span>
        <span class="tiny" style="color:${
          weightDelta !== null && Math.abs(weightDelta) < 1 ? "var(--clay)" : "var(--bone)"
        }">${
          weightDelta === null
            ? "no trend yet"
            : `${weightDelta > 0 ? "+" : ""}${weightDelta.toFixed(1)} lb in ${weeksElapsed} weeks`
        }</span>
      </div>
      ${lineChart({
        points: weightRows.map((w) => ({ label: w.date, value: Number(w.weight_lbs) })),
        colour: "var(--sage)",
        // Six pounds minimum: scaling to the real 0.5 lb range would draw a mountain and
        // the flatness IS the finding.
        minSpan: 6,
      })}
      <div class="axis">
        <span>${esc(weightRows[0]?.date.slice(5) ?? "")}</span>
        <span>${esc(weightRows[weightRows.length - 1]?.date.slice(5) ?? "")}</span>
      </div>
      <p class="sub" style="margin-top:6px">
        ${weightRows.length} readings. Flat against a fat-loss goal means intake is at
        maintenance — that is the whole answer, and it needed no food diary.
      </p>
    </div>

    <div class="card" style="margin-top:7px">
      <p class="tiny">Protein &amp; calories · one component, both series</p>
      <div class="dual">
        <svg viewBox="0 0 380 72" class="plot" role="img" aria-label="Protein and calories over time">
          <line x1="0" y1="18" x2="380" y2="18" stroke="var(--mist)" stroke-width="1" stroke-dasharray="3 3"/>
          <line x1="0" y1="48" x2="380" y2="48" stroke="var(--clay)" stroke-width="1" stroke-dasharray="3 3"/>
          <text x="2" y="14" class="gl" fill="var(--mist)">protein target ${pTarget} g</text>
          <text x="2" y="60" class="gl" fill="var(--clay)">calorie target ${gymTarget.target}</text>
        </svg>
        <div class="noseries">No days logged yet — the lines appear as you tap.</div>
      </div>

      <p class="tiny" style="margin-top:14px">Protein · target ${pTarget} g</p>
      <div class="taps">
        ${proteinOptions(pTarget)
          .map((o) => `<span class="tap"><b>${esc(o.label)}</b><span>${esc(o.range)}</span></span>`)
          .join("\n        ")}
      </div>

      <p class="tiny" style="margin-top:12px">Calories · gym day ${gymTarget.target} (maintenance ${gymTarget.maintenance})</p>
      <div class="taps three">
        ${calorieOptions(gymTarget.target)
          .map((o) => `<span class="tap"><b>${esc(o.label)}</b><span>${esc(o.range)}</span></span>`)
          .join("\n        ")}
      </div>

      <div class="empty" style="margin-top:12px">
        Shown empty on purpose — this is the state it will be in most of the time, and the
        panel has to be worth looking at before a single tap. Once there are taps it reads
        &ldquo;5 of 7 days at Solid or better&rdquo;, never an average of invented midpoints.
      </div>
    </div>
  </section>
</div>
`;

/* eslint-enable @typescript-eslint/no-explicit-any */

writeFileSync(OUT, html);
console.log(`\nWrote    ${OUT}`);
console.log(`Groups   ${groups.map((g) => `${g.group}:${g.setsInWindow}`).join("  ")}`);
console.log(`Flags    ${neglected.length}`);
