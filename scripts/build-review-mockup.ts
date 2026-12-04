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

const [{ data: exRows }, { data: planned }, { data: weights }, { data: sessions }, { data: profile }] =
  await Promise.all([
    db.from("exercises").select("id, name, muscle_group, preference"),
    db.from("planned_exercises").select("exercises(muscle_group)"),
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

// --- attendance by ISO week -------------------------------------------------
function mondayOf(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  const dow = d.getUTCDay() === 0 ? 7 : d.getUTCDay();
  d.setUTCDate(d.getUTCDate() - (dow - 1));
  return d.toISOString().slice(0, 10);
}
const weeks = new Map<string, { logged: number; attendance: number }>();
for (let i = 7; i >= 0; i--) {
  const d = new Date(`${TODAY}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - i * 7);
  weeks.set(mondayOf(d.toISOString().slice(0, 10)), { logged: 0, attendance: 0 });
}
for (const s of ((sessions ?? []) as any[])) {
  const wk = weeks.get(mondayOf(s.date));
  if (!wk) continue;
  if (s.data_quality === "attendance_only") wk.attendance += 1;
  else wk.logged += 1;
}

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

/* ---------------------------------------------------------------- silhouette */
/*
 * One hand-authored figure, seven regions, tinted by days since trained. This is the
 * summary view; the table below is the drill-down. It is the opposite call from the
 * 37 exercise thumbnails that were rejected — that would have been licensed artwork
 * telling him what he already knew, this is 40 lines of path data showing him something
 * seven numbers cannot.
 */
function tintFor(g: { neverTrained: boolean; daysSinceTrained: number | null }) {
  if (g.neverTrained) return "var(--alert)";
  if (g.daysSinceTrained === null) return "var(--line)";
  if (g.daysSinceTrained <= 3) return "var(--moss)";
  if (g.daysSinceTrained <= 7) return "var(--sage)";
  if (g.daysSinceTrained <= 14) return "var(--clay)";
  return "var(--alert)";
}
const tint = Object.fromEntries(groups.map((g) => [g.group, tintFor(g)]));
const sinceLabel = (g: { neverTrained: boolean; daysSinceTrained: number | null }) =>
  g.neverTrained ? "never trained" : `${g.daysSinceTrained}d ago`;

const REGIONS = [
  ["Shoulders", "M 50 40 q -16 1 -21 10 q 7 5 21 5 q 14 0 21 -5 q -5 -9 -21 -10 z"],
  ["Chest", "M 29 56 q 7 6 21 6 q 14 0 21 -6 l 0 15 q -8 6 -21 6 q -13 0 -21 -6 z"],
  ["Back", "M 14 54 q 6 -8 13 -11 l 0 30 q -8 -4 -13 -19 z M 86 54 q -6 -8 -13 -11 l 0 30 q 8 -4 13 -19 z"],
  ["Biceps", "M 24 60 q -5 10 -4 22 q 4 2 7 0 q 0 -13 3 -22 z M 76 60 q 5 10 4 22 q -4 2 -7 0 q 0 -13 -3 -22 z"],
  ["Triceps", "M 19 62 q -5 11 -3 23 q -4 1 -6 -1 q -1 -13 4 -23 z M 81 62 q 5 11 3 23 q 4 1 6 -1 q 1 -13 -4 -23 z"],
  ["Core", "M 31 79 q 8 5 19 5 q 11 0 19 -5 l -2 24 q -7 4 -17 4 q -10 0 -17 -4 z"],
  ["Legs", "M 33 106 q 7 4 17 4 q 10 0 17 -4 l -4 46 q -5 3 -9 0 l -2 -34 l -4 0 l -2 34 q -4 3 -9 0 z"],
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

  /* silhouette + group list side by side; the figure is the summary, the list the detail */
  .balance{display:grid;grid-template-columns:118px 1fr;gap:14px;align-items:start}
  .figure{background:var(--surface-2);border:1px solid var(--line);border-radius:16px;padding:8px}
  .glist{display:flex;flex-direction:column;gap:6px}
  .g{display:grid;grid-template-columns:8px 1fr auto;gap:9px;align-items:center;
     background:var(--surface);border:1px solid var(--line);border-radius:11px;padding:8px 10px}
  .dot{width:8px;height:8px;border-radius:50%}
  .gname{font-size:13px;font-weight:600;line-height:1.25}
  .gmeta{font-family:var(--mono);font-size:10.5px;color:var(--steel)}
  .gw{font-family:var(--mono);font-size:12.5px;font-variant-numeric:tabular-nums;text-align:right}

  .bars{display:flex;align-items:flex-end;gap:5px;height:72px;margin-top:4px}
  .bar{flex:1;display:flex;flex-direction:column;justify-content:flex-end;gap:2px;height:100%}
  .fill{background:var(--mist);border-radius:3px 3px 0 0;min-height:2px}
  .fill.att{background:repeating-linear-gradient(45deg,var(--steel),var(--steel) 2px,transparent 2px,transparent 4px);border:1px solid var(--steel)}
  .barlab{font-family:var(--mono);font-size:9px;color:var(--steel);text-align:center}

  table{width:100%;border-collapse:collapse}
  td,th{text-align:left;padding:7px 0;border-bottom:1px solid var(--line-soft);font-size:13px}
  th{font-family:var(--mono);font-size:10px;letter-spacing:.1em;text-transform:uppercase;color:var(--steel);font-weight:600}
  td.n{text-align:right;font-family:var(--mono);font-variant-numeric:tabular-nums}

  .taps{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-top:8px}
  .tap{background:var(--surface-2);border:1px solid var(--line);border-radius:11px;padding:9px 10px}
  .tap b{display:block;font-size:13px;font-weight:600}
  .tap span{font-family:var(--mono);font-size:10.5px;color:var(--steel)}
  .taps.three{grid-template-columns:repeat(3,1fr)}

  .empty{border:1px dashed var(--line);border-radius:14px;padding:14px;color:var(--muted);font-size:12.5px}
  .flag{border-left:2px solid var(--alert);padding-left:10px;margin-top:9px;font-size:12.5px;color:var(--bone)}
  .legend{display:flex;gap:10px;flex-wrap:wrap;margin-top:8px}
  .legend i{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:4px}
  .legend span{font-family:var(--mono);font-size:9.5px;letter-spacing:.08em;text-transform:uppercase;color:var(--steel)}
  @media (max-width:380px){ .balance{grid-template-columns:1fr} }
</style>

<div class="note">
  Mockup for review · generated ${TODAY} from the live database · every number here is real
</div>

<div class="wrap">
  <span class="eyebrow">Review</span>
  <h1>Where you actually are</h1>
  <p class="sub" style="margin-top:8px">
    Four weeks of lifting, eight of turning up. Nothing here is a projection.
  </p>

  <!-- ============ 1. strength by muscle group ============ -->
  <section>
    <h2>Am I getting stronger — everywhere?</h2>
    <div class="balance">
      <div class="figure">
        <svg viewBox="0 0 100 160" width="100%" role="img" aria-label="Body map by muscle group">
          ${REGIONS.map(
            ([g, d]) =>
              `<path d="${d}" fill="${tint[g] ?? "var(--line)"}" opacity="${
                (groups.find((x) => x.group === g)?.neverTrained ?? true) ? ".95" : ".8"
              }" stroke="var(--ink)" stroke-width=".7"/>`,
          ).join("\n          ")}
          <circle cx="50" cy="28" r="10" fill="var(--line)" stroke="var(--ink)" stroke-width=".7"/>
        </svg>
        <div class="legend">
          <span><i style="background:var(--moss)"></i>≤3d</span>
          <span><i style="background:var(--sage)"></i>≤7d</span>
          <span><i style="background:var(--clay)"></i>≤14d</span>
          <span><i style="background:var(--alert)"></i>stale</span>
        </div>
      </div>

      <div class="glist">
        ${groups
          .map(
            (g) => `<div class="g">
          <span class="dot" style="background:${tint[g.group]}"></span>
          <span>
            <span class="gname">${esc(g.group)}</span>
            <span class="gmeta">${esc(sinceLabel(g))} · ${g.setsInWindow} sets / 4wk${
              g.stalled.length ? " · stalled" : ""
            }</span>
          </span>
          <span class="gw">${
            g.starred
              ? `${g.starred.workingWeight ?? "—"}<br><span class="gmeta">${esc(
                  g.starred.name.replace(/ \(.*\)$/, ""),
                )}</span>`
              : '<span class="gmeta">no<br>starred lift</span>'
          }</span>
        </div>`,
          )
          .join("\n        ")}
      </div>
    </div>

    ${neglected.map((l) => `<p class="flag">${esc(l)}</p>`).join("\n    ")}
  </section>

  <!-- ============ 2. starred lifts ============ -->
  <section>
    <h2>The starred lifts</h2>
    <div class="card">
      <table>
        <tr><th>Lift</th><th class="n">Next</th><th class="n">Last moved</th></tr>
        ${groups
          .flatMap((g) => (g.starred ? [{ g, st: g.starred }] : []))
          .map(
            ({ g, st }) => `<tr>
          <td>${esc(st.name)}<br><span class="gmeta">${esc(g.group)}</span></td>
          <td class="n">${st.workingWeight ?? "find it"}${st.workingWeight ? " lb" : ""}</td>
          <td class="n">${st.lastMoved ? esc(st.lastMoved.slice(5)) : "never"}</td>
        </tr>`,
          )
          .join("\n        ")}
      </table>
    </div>
  </section>

  <!-- ============ 3. turning up ============ -->
  <section>
    <h2>Am I turning up?</h2>
    <div class="card">
      <div class="bars">
        ${[...weeks.entries()]
          .map(([wk, v]) => {
            const max = Math.max(1, ...[...weeks.values()].map((x) => x.logged + x.attendance));
            const h = ((v.logged + v.attendance) / max) * 100;
            const attH = v.logged + v.attendance ? (v.attendance / (v.logged + v.attendance)) * h : 0;
            return `<span class="bar" title="${wk}">
          ${v.attendance ? `<span class="fill att" style="height:${attH}%"></span>` : ""}
          ${v.logged ? `<span class="fill" style="height:${h - attH}%"></span>` : ""}
          <span class="barlab">${wk.slice(8)}/${wk.slice(5, 7)}</span>
        </span>`;
          })
          .join("\n        ")}
      </div>
      <p class="sub" style="margin-top:10px">
        Solid is a session with logged sets. Hatched is attendance only — it happened, the
        numbers did not survive. ${esc(String(ctx.observed.daysSinceLastSession ?? "—"))} days
        since the last session.
      </p>
    </div>
  </section>

  <!-- ============ 4. are the plans honest ============ -->
  <section>
    <h2>Are the plans honest?</h2>
    <div class="card">
      <div class="row">
        <span class="mono" style="font-size:26px">${esc(
          String(ctx.observed.medianSessionMin ?? "—"),
        )}<span class="tiny"> min median</span></span>
        <span class="tiny">against a 30 min budget</span>
      </div>
      <table style="margin-top:10px">
        ${durations
          .map(
            (d) => `<tr><td>${esc(d.date.slice(5))}</td>
          <td class="n">${d.sets} sets</td>
          <td class="n" style="color:${d.min > 35 ? "var(--clay)" : "var(--bone)"}">${d.min} min</td></tr>`,
          )
          .join("\n        ")}
      </table>
    </div>
  </section>

  <!-- ============ 5. weight ============ -->
  <section>
    <h2>Weight</h2>
    <div class="card">
      <div class="row">
        <span class="mono" style="font-size:26px">${
          weightRows.length ? esc(Number(weightRows[weightRows.length - 1].weight_lbs).toFixed(1)) : "—"
        }<span class="tiny"> lb</span></span>
        <span class="tiny">${
          weightRows.length > 1
            ? `${(
                Number(weightRows[weightRows.length - 1].weight_lbs) -
                Number(weightRows[0].weight_lbs)
              ).toFixed(1)} lb since ${esc(weightRows[0].date.slice(5))}`
            : "no trend yet"
        }</span>
      </div>
      <p class="sub" style="margin-top:8px">
        ${weightRows.length} readings. Flat for three and a half months against a fat-loss
        goal, which is the whole answer: intake is at maintenance.
      </p>
      <table style="margin-top:8px">
        ${weightRows
          .slice()
          .reverse()
          .map((w) => `<tr><td>${esc(w.date)}</td><td class="n">${Number(w.weight_lbs).toFixed(1)} lb</td></tr>`)
          .join("\n        ")}
      </table>
    </div>
  </section>

  <!-- ============ 6. nutrition — deliberately shown empty ============ -->
  <section>
    <h2>Protein &amp; calories</h2>
    <div class="card">
      <p class="tiny">Protein · target ${pTarget} g</p>
      <div class="taps">
        ${proteinOptions(pTarget)
          .map((o) => `<span class="tap"><b>${esc(o.label)}</b><span>${esc(o.range)}</span></span>`)
          .join("\n        ")}
      </div>

      <p class="tiny" style="margin-top:14px">Calories · gym day target ${
        gymTarget.target
      } (maintenance ${gymTarget.maintenance})</p>
      <div class="taps three">
        ${calorieOptions(gymTarget.target)
          .map((o) => `<span class="tap"><b>${esc(o.label)}</b><span>${esc(o.range)}</span></span>`)
          .join("\n        ")}
      </div>

      <div class="empty" style="margin-top:14px">
        <strong style="color:var(--bone)">Nothing logged yet.</strong><br>
        This is the empty state on purpose — the panel has to be useful before a single tap,
        because a dashboard that degrades into blank tiles is how nutrition tracking fails a
        second time. Once there are taps it reads “5 of 7 days at Solid or better”, never an
        average of invented midpoints.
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
