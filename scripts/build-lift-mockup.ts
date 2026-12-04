#!/usr/bin/env node
/**
 * Writes docs/design/lift.html from the LIVE database.
 *
 * Re-mockup of the Lift screen. The complaints it answers, verbatim: the page is scrolling
 * text and not sleek; it should say which day is what muscle group or theme and why; tapping
 * a day should open the workout; and it must be possible to do Friday's session on Thursday
 * when the week moves, because the rigid flow makes it hard to use.
 *
 * Usage: npx vite-node scripts/build-lift-mockup.ts
 */
import { createClient } from "@supabase/supabase-js";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const env: Record<string, string> = {};
for (const line of readFileSync(".env.local", "utf8").split("\n")) {
  const i = line.indexOf("=");
  const t = line.trim();
  if (!t || t.startsWith("#") || i < 0) continue;
  env[line.slice(0, i).trim()] = line.slice(i + 1).trim();
}
for (const k of ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]) {
  if (!env[k]) throw new Error(`${k} is missing from .env.local`);
}

const USER = "7e450fac-ac37-4b2e-b271-ca3afc6ae63f";
const TODAY = new Date().toISOString().slice(0, 10);
const OUT = resolve("docs/design/lift.html");

const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

/* eslint-disable @typescript-eslint/no-explicit-any */
const [{ data: plan }, { data: planned }, { data: done }, { data: profile }] = await Promise.all([
  db
    .from("week_plans")
    .select("id, week_number, starts_on, ends_on, notes")
    .eq("user_id", USER)
    .eq("status", "active")
    .maybeSingle(),
  db
    .from("planned_sessions")
    .select(
      "id, date, dow, session_name, time_budget_min, warmup_min, headline, " +
        "planned_exercises(sort_order, sets, target_weight, target_reps, rest_sec, tag, " +
        "coaching_note, exercises(name, muscle_group))",
    )
    .eq("user_id", USER)
    .order("date"),
  db
    .from("sessions")
    .select("planned_session_id, date, status, active_ms, set_logs(id)")
    .eq("user_id", USER),
  db.from("profiles").select("checkin_dow, display_name").eq("id", USER).maybeSingle(),
]);

if (!plan) throw new Error("No active plan — nothing to mock.");

const sessions = ((planned ?? []) as any[])
  .filter((s) => s.date >= plan.starts_on && s.date <= plan.ends_on)
  .map((s) => {
    const groups: Record<string, number> = {};
    for (const e of s.planned_exercises ?? []) {
      const g = e.exercises?.muscle_group ?? "Other";
      groups[g] = (groups[g] ?? 0) + 1;
    }
    const state = ((done ?? []) as any[]).find((d) => d.planned_session_id === s.id);
    return {
      id: s.id as string,
      date: s.date as string,
      dow: s.dow as string,
      name: s.session_name as string,
      budget: s.time_budget_min as number,
      warmup: (s.warmup_min ?? null) as number | null,
      headline: (s.headline ?? "") as string,
      groups,
      exercises: ((s.planned_exercises ?? []) as any[])
        .slice()
        .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
        .map((e) => ({
          name: e.exercises?.name ?? "Unknown",
          group: e.exercises?.muscle_group ?? "Other",
          sets: e.sets as number,
          weight: e.target_weight === null ? null : Number(e.target_weight),
          reps: e.target_reps as string,
          rest: e.rest_sec as number,
          tag: (e.tag ?? null) as string | null,
          note: (e.coaching_note ?? "") as string,
        })),
      /** A rest day is a prescription with no real work, which the model expresses badly. */
      isRest: /rest/i.test(s.session_name as string),
      status: (state?.status ?? null) as string | null,
      loggedSets: state?.set_logs?.length ?? 0,
      actualMin: state?.active_ms ? Math.round(Number(state.active_ms) / 60000) : null,
      actualDate: (state?.date ?? null) as string | null,
    };
  });
/* eslint-enable @typescript-eslint/no-explicit-any */

const esc = (s: unknown) =>
  String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c] ?? c);

/**
 * The theme, as two or three words.
 *
 * The session names the model writes are long and sometimes carry an em-dash explainer —
 * "Full Body — return from illness". The theme is the half before the dash; the rest is
 * reasoning and belongs in the line below, which is most of the fix for "scrolling text".
 */
function theme(name: string): string {
  return name.split(/\s+[—–-]\s+/)[0].trim();
}
function subtitle(name: string): string {
  const parts = name.split(/\s+[—–-]\s+/);
  return parts.length > 1 ? parts.slice(1).join(" — ").trim() : "";
}

/** The muscle groups a session actually trains, biggest share first. */
function groupLabel(groups: Record<string, number>): string {
  return Object.entries(groups)
    .sort((a, b) => b[1] - a[1])
    .map(([g]) => g)
    .join(" · ");
}

const GROUP_COLOUR: Record<string, string> = {
  Chest: "var(--mist)",
  Back: "var(--mist)",
  Shoulders: "var(--sage)",
  Legs: "var(--clay)",
  Biceps: "var(--moss)",
  Triceps: "var(--moss)",
  Core: "var(--steel)",
};

const todaySession = sessions.find((s) => s.date === TODAY) ?? null;

/*
 * The week strip, over the plan's ACTUAL dates with weekdays derived from each date.
 *
 * The first version walked seven days from `starts_on` and labelled them Mon..Sun from a
 * fixed array, on the assumption that a plan always begins on a Monday. This one does not:
 * it is the mid-week replan and starts on a Thursday, so the strip cheerfully labelled
 * 3 December as "Mon" and marked the wrong cell as today. Reading the generated output
 * caught it; the code looked fine.
 *
 * The range is the plan's own, so a partial week shows four cells rather than three blanks.
 */
const DOW_FROM_DATE = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** ISO weekday the user checks in on: 1 is Monday, 7 is Sunday. */
const CHECKIN_DOW = (profile?.checkin_dow ?? 7) as number;
const isoDow = (d: Date) => (d.getUTCDay() === 0 ? 7 : d.getUTCDay());
const STRIP = (() => {
  const out: Array<{
    date: string;
    dow: string;
    trains: boolean;
    done: boolean;
    isToday: boolean;
    isCheckin: boolean;
  }> = [];
  for (
    let d = new Date(`${plan.starts_on}T00:00:00Z`);
    d.toISOString().slice(0, 10) <= plan.ends_on;
    d.setUTCDate(d.getUTCDate() + 1)
  ) {
    const date = d.toISOString().slice(0, 10);
    const s = sessions.find((x) => x.date === date);
    out.push({
      date,
      dow: DOW_FROM_DATE[d.getUTCDay()],
      trains: Boolean(s && !s.isRest),
      done: s?.status === "completed",
      isToday: date === TODAY,
      isCheckin: isoDow(d) === CHECKIN_DOW,
    });
  }
  return out;
})();


/*
 * Three groups, not one flat list.
 *
 * A single list made the reader sort it themselves — and it hid a third case entirely.
 * "Missed" is a training day already past with nothing logged, which the flat list showed
 * identically to one still to come. That is the group most worth acting on, and now that
 * a session records the day it was actually done, acting on it is one tap.
 *
 * Up next leads, because this screen's job is getting from the doorway to the first set.
 * Done is history and sits last.
 */
type Session = (typeof sessions)[number];

/**
 * One day row: a label plus a body, not a details element.
 *
 * A details element cannot be opened from somewhere else on the page, and the strip chips
 * have to open the matching day — "what happens when I click one of these?" was a fair
 * question, and the answer was nothing. One hidden radio per day, with both the chip and
 * the row header as labels for it, makes the two controls open the same thing. Still no
 * JavaScript.
 */
function dayRow(s: Session): string {
  const missed = s.date < TODAY && s.status !== "completed" && !s.isRest;
  return `<label class="day r-${s.date}" for="sel-${s.date}">
      <span class="when"><b>${esc(s.dow)}</b><span>${esc(s.date.slice(5))}</span></span>
      <span class="what">
        <b>${esc(theme(s.name))}</b>
        <span class="groups">
          ${
            s.isRest
              ? '<span class="gp" style="background:var(--steel)">rest</span>'
              : Object.entries(s.groups)
                  .sort((a, b) => b[1] - a[1])
                  .map(
                    ([g, n]) =>
                      `<span class="gp" style="background:${GROUP_COLOUR[g] ?? "var(--line)"}">${esc(g)} ${n}</span>`,
                  )
                  .join("")
          }
        </span>
      </span>
      <span class="dur">
        ${s.isRest ? "—" : `${s.budget}m`}
        ${
          s.status === "completed"
            ? `<span class="doneflag">done${s.actualMin ? ` ${s.actualMin}m` : ""}</span>`
            : missed
              ? '<span class="doneflag" style="color:var(--clay)">not done</span>'
              : ""
        }
      </span>
    </label>
    <div class="dbody b-${s.date}">
      <p class="why2">${esc(subtitle(s.name) || s.headline)}</p>
      ${
        s.isRest
          ? ""
          : s.exercises
              .map(
                (e) => `<span class="ex">
        <span class="bar" style="background:${GROUP_COLOUR[e.group] ?? "var(--line)"}"></span>
        <span>
          <b>${esc(e.name)}</b>
          <span class="sub">${e.sets} × ${esc(e.reps)} · rest ${e.rest}s${
            e.tag ? ` · ${esc(e.tag)}` : ""
          }</span>
        </span>
        <span class="w">${e.weight === null ? "find it" : `${e.weight}`}</span>
      </span>`,
              )
              .join("\n      ")
      }
      ${
        s.isRest
          ? ""
          : `<div class="acts">
        ${
          s.status === "completed"
            ? `<a class="act" href="#">See the recap${
                s.actualDate && s.actualDate !== s.date
                  ? ` · done ${esc(s.actualDate.slice(5))}`
                  : ""
              }</a>`
            : `<a class="act primary" href="#">Do this today</a>
               <a class="act" href="#">Open ${esc(s.dow)}</a>`
        }
      </div>
      ${
        s.status !== "completed"
          ? `<p class="flag">Starting it today files it under today, not ${esc(
              s.dow,
            )} — the prescription stays as written and the session records when you actually did it.</p>`
          : ""
      }`
      }
    </div>`;
}

/*
 * The check-in reminder.
 *
 * This is the first screen the app opens on, so the weekly ritual belongs here — it is
 * the thing that produces next week's plan, and nothing currently reminds anyone it is
 * due. Deliberately quiet until it is actually due: a call to action that shouts two days
 * early is one you learn to ignore, which is how the nutrition ask failed.
 */
const CHECKIN = (() => {
  const cell = STRIP.find((c) => c.isCheckin);
  if (!cell) return null;
  const days = Math.round(
    (new Date(`${cell.date}T00:00:00Z`).getTime() - new Date(`${TODAY}T00:00:00Z`).getTime()) /
      86_400_000,
  );
  if (days > 0) {
    return {
      label: `Check in ${cell.dow}`,
      sub: `${days} day${days === 1 ? "" : "s"} away · builds week ${plan.week_number + 1}`,
      cta: "Remind me",
    };
  }
  return {
    label: days === 0 ? `Check in today` : `Check-in is ${-days} day${-days === 1 ? "" : "s"} overdue`,
    sub: `Builds week ${plan.week_number + 1} from what you logged`,
    cta: "Start check-in",
  };
})();

/** Dates with a real session, so only those get a radio and the CSS rules for it. */
const SELECTABLE = sessions.filter((s) => !s.isRest).map((s) => s.date);

const rest = sessions.filter((s) => s.date !== TODAY);
const GROUPS = [
  {
    label: "Up next",
    rows: rest.filter((s) => s.date > TODAY && s.status !== "completed"),
  },
  {
    label: "Missed — still doable today",
    rows: rest.filter((s) => s.date < TODAY && s.status !== "completed" && !s.isRest),
  },
  {
    label: "Done this week",
    rows: rest.filter((s) => s.status === "completed"),
  },
];


const html = `<title>Lift</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Hanken+Grotesk:wght@300;400;500;600;700&family=IBM+Plex+Mono:wght@400;500;600&display=swap">

<style>
  :root{
    --ink:#0C1014; --surface:#141A20; --surface-2:#19212a;
    --line:#2B353D; --line-soft:#202a33;
    --muted:#9BA39C; --bone:#DEDECB; --steel:#7C857E;
    --sage:#CFD5B4; --mist:#7F9BA0; --clay:#D08A6B; --moss:#7FA06A; --alert:#E37E6B;
    --sans:"Hanken Grotesk",ui-sans-serif,system-ui,sans-serif;
    --mono:"IBM Plex Mono",ui-monospace,Menlo,monospace;
  }
  *{box-sizing:border-box}
  body{margin:0;background:var(--ink);color:var(--bone);font-family:var(--sans);
       line-height:1.5;-webkit-font-smoothing:antialiased}
  .note{max-width:430px;margin:0 auto;padding:16px 20px;border-bottom:1px solid var(--line);
        color:var(--steel);font-family:var(--mono);font-size:10.5px;line-height:1.7;
        text-transform:uppercase;letter-spacing:.1em}
  .wrap{max-width:430px;margin:0 auto;padding:22px 20px 90px}

  header{display:flex;align-items:baseline;justify-content:space-between}
  .eyebrow{font-family:var(--mono);font-size:10.5px;font-weight:700;letter-spacing:.16em;
           text-transform:uppercase;color:var(--steel)}

  /* ---- week strip: the whole week in one glance, no scrolling ---- */
  /* Columns match the days the plan actually covers: this one is a four-day mid-week
     replan, and a fixed seven would squeeze it into the left half of the screen. */
  .strip{display:grid;grid-template-columns:repeat(${STRIP.length},1fr);gap:4px;margin-top:16px}
  .d{display:flex;flex-direction:column;align-items:center;gap:4px;padding:7px 0 6px;
     border-radius:10px;border:1px solid transparent;background:var(--surface);
     text-decoration:none;color:inherit}
  .d.today{border-color:var(--sage);background:var(--surface-2)}
  .d.off{background:transparent}
  .dl{font-family:var(--mono);font-size:9px;letter-spacing:.08em;text-transform:uppercase;
      color:var(--steel)}
  .dd{font-family:var(--mono);font-size:12px;font-variant-numeric:tabular-nums}
  .pip{width:16px;height:3px;border-radius:2px;background:var(--line)}
  .pip.done{background:var(--moss)}
  /* Check-in day: a ring rather than another colour, so it reads as a different kind of
     thing from a training day rather than a fourth training state. */
  .d.checkin{box-shadow:inset 0 0 0 1px var(--clay)}
  .ci{display:flex;align-items:center;gap:9px;margin-top:10px;padding:10px 12px;
      border:1px solid var(--clay);border-radius:12px;background:var(--surface);
      text-decoration:none;color:inherit}
  .ci b{font-size:13px;font-weight:600;line-height:1.25;display:block}
  .ci span{font-family:var(--mono);font-size:10px;letter-spacing:.08em;
           text-transform:uppercase;color:var(--steel)}
  .ci .pill{margin-left:auto;border:1px solid var(--clay);border-radius:999px;
            padding:6px 11px;font-family:var(--mono);font-size:10px;letter-spacing:.1em;
            text-transform:uppercase;color:var(--clay);white-space:nowrap}

  /* ---- today ---- */
  .hero{margin-top:14px;border-radius:18px;background:var(--sage);color:var(--ink);
        padding:16px 16px 14px;display:flex;flex-direction:column;gap:10px}
  .hero .tag{font-family:var(--mono);font-size:9.5px;font-weight:700;letter-spacing:.14em;
             text-transform:uppercase;color:rgba(12,16,20,.55)}
  .hero h1{margin:0;font-size:27px;line-height:1.02;letter-spacing:-.03em;
           text-transform:uppercase;font-weight:600}
  .hero .why{font-size:13px;line-height:1.4;color:rgba(12,16,20,.78)}
  .hero .meta{display:flex;gap:12px;font-family:var(--mono);font-size:10.5px;
              letter-spacing:.06em;text-transform:uppercase;color:rgba(12,16,20,.6)}
  .go{display:block;border-radius:999px;background:var(--ink);color:var(--sage);
      padding:13px;text-align:center;font-size:13.5px;font-weight:700;
      letter-spacing:.1em;text-transform:uppercase;text-decoration:none}

  .rest{margin-top:14px;border:1px solid var(--line);border-radius:18px;
        background:var(--surface);padding:16px;display:flex;flex-direction:column;gap:8px}
  .rest h1{margin:0;font-size:24px;line-height:1;letter-spacing:-.02em;
           text-transform:uppercase;font-weight:600;color:var(--bone)}

  /* ---- the rest of the week, one line each until tapped ---- */
  h2{font-family:var(--mono);font-size:10px;font-weight:700;letter-spacing:.16em;
     text-transform:uppercase;color:var(--steel);margin:24px 0 8px}
  .dsel{position:absolute;opacity:0;pointer-events:none}
  label.day{display:grid;grid-template-columns:38px 1fr auto;gap:11px;align-items:center;
            padding:11px 13px;cursor:pointer;background:var(--surface);
            border:1px solid var(--line);border-radius:14px;margin-bottom:6px}
  .dbody{display:none;background:var(--surface);border:1px solid var(--sage);
         border-top:0;border-radius:0 0 14px 14px;margin:-12px 0 6px;padding:11px 13px 13px}
  ${SELECTABLE.map(
    (d) =>
      `.wrap:has(#sel-${d}:checked) .r-${d}{border-color:var(--sage);border-radius:14px 14px 0 0;margin-bottom:0}\n` +
      `  .wrap:has(#sel-${d}:checked) .b-${d}{display:block}\n` +
      `  .wrap:has(#sel-${d}:checked) .c-${d}{border-color:var(--sage);background:var(--surface-2)}`,
  ).join("\n  ")}
  .when{display:flex;flex-direction:column;gap:1px}
  .when b{font-family:var(--mono);font-size:12px;font-weight:600;line-height:1}
  .when span{font-family:var(--mono);font-size:9px;color:var(--steel)}
  .what b{display:block;font-size:14px;font-weight:600;line-height:1.2}
  .groups{display:flex;gap:4px;align-items:center;margin-top:4px;flex-wrap:wrap}
  .gp{font-family:var(--mono);font-size:8.5px;letter-spacing:.08em;text-transform:uppercase;
      color:var(--ink);border-radius:3px;padding:1px 4px}
  .dur{font-family:var(--mono);font-size:11px;color:var(--steel);text-align:right}
  .doneflag{font-family:var(--mono);font-size:9px;letter-spacing:.1em;text-transform:uppercase;
            color:var(--moss)}

  .why2{font-size:12.5px;line-height:1.45;color:var(--muted);margin:0 0 10px}
  .ex{display:grid;grid-template-columns:3px 1fr auto;gap:9px;align-items:baseline;
      padding:7px 0;border-bottom:1px solid var(--line-soft)}
  .ex:last-of-type{border-bottom:0}
  .bar{width:3px;height:100%;min-height:15px;border-radius:2px}
  .ex b{font-size:13px;font-weight:600;line-height:1.25}
  .ex .sub{display:block;font-family:var(--mono);font-size:10px;color:var(--steel);margin-top:1px}
  .ex .w{font-family:var(--mono);font-size:13px;font-variant-numeric:tabular-nums;text-align:right}
  .acts{display:flex;gap:6px;margin-top:11px}
  .act{flex:1;border:1px solid var(--line);border-radius:999px;padding:10px;
       text-align:center;font-family:var(--mono);font-size:10.5px;letter-spacing:.1em;
       text-transform:uppercase;color:var(--muted);text-decoration:none}
  .act.primary{border-color:var(--sage);color:var(--sage)}
  .flag{margin-top:9px;border-left:2px solid var(--clay);padding-left:9px;
        font-size:12px;line-height:1.4;color:var(--muted)}
  .weeknote{margin-top:22px;border:1px solid var(--line);border-radius:14px;
            background:var(--surface);padding:13px}
  .weeknote p{margin:0;font-size:12.5px;line-height:1.5;color:var(--muted)}
</style>

<div class="note">
  Lift — re-mockup · generated ${TODAY} from the live database · every number real
</div>

<div class="wrap">
  <!--
    One hidden radio per day with a session. Both the strip chip and the day row are
    labels for it, so tapping either opens that day — which is what the strip was missing.
  -->
  ${SELECTABLE.map(
    (d) => `<input type="radio" name="day" id="sel-${d}" class="dsel">`,
  ).join("\n  ")}

  <header>
    <span class="eyebrow">Navin</span>
    <span class="eyebrow">Week ${plan.week_number}</span>
  </header>

  <!--
    The week in one row. Replaces scrolling to find out what is coming: seven chips, a
    coloured pip for a training day, green once it is done, today outlined.
  -->
  <div class="strip">
    ${STRIP.map((c) =>
      c.trains
        ? `<label class="d c-${c.date}${c.isToday ? " today" : ""}${
            c.isCheckin ? " checkin" : ""
          }" for="sel-${c.date}">
      <span class="dl">${esc(c.dow)}</span>
      <span class="dd">${esc(c.date.slice(8))}</span>
      <span class="pip${c.done ? " done" : ""}"></span>
    </label>`
        : `<span class="d off${c.isToday ? " today" : ""}${c.isCheckin ? " checkin" : ""}">
      <span class="dl">${esc(c.dow)}</span>
      <span class="dd">${esc(c.date.slice(8))}</span>
      <span class="pip" style="background:transparent"></span>
    </span>`,
    ).join("\n    ")}
  </div>

  ${CHECKIN
    ? `<a class="ci" href="#">
    <span>
      <b>${esc(CHECKIN.label)}</b>
      <span>${esc(CHECKIN.sub)}</span>
    </span>
    <span class="pill">${esc(CHECKIN.cta)}</span>
  </a>`
    : ""}

  ${
    todaySession && !todaySession.isRest
      ? `<div class="hero">
    <span class="tag">${esc(todaySession.dow)} · today${
      todaySession.status === "completed" ? " · done" : ""
    }</span>
    <h1>${esc(theme(todaySession.name))}</h1>
    <span class="meta">
      <span>${esc(groupLabel(todaySession.groups))}</span>
      <span>${todaySession.budget} min</span>
      <span>${todaySession.exercises.length} lifts</span>
    </span>
    <p class="why">${esc(subtitle(todaySession.name) || todaySession.headline)}</p>
    <a class="go" href="#">${
      todaySession.status === "completed"
        ? `See the recap · ${todaySession.actualMin ?? "?"} min`
        : "Start"
    }</a>
  </div>`
      : `<div class="rest">
    <span class="eyebrow">Today</span>
    <h1>Rest day</h1>
    <p class="why2" style="margin:0">
      Deliberate, not a missed session. Log your weight below, or pull a session forward
      from any day this week.
    </p>
  </div>`
  }

  ${GROUPS.filter((g) => g.rows.length)
    .map(
      (g) => `<h2>${esc(g.label)}${
        g.rows.length > 1 ? ` <span style="color:var(--line)">${g.rows.length}</span>` : ""
      }</h2>
  ${g.rows.map(dayRow).join("\n  ")}`,
    )
    .join("\n\n  ")}
    })
    .join("\n  ")}

  <div class="weeknote">
    <span class="eyebrow">Coach's advice</span>
    <p style="margin-top:6px">${esc(
      (plan.notes ?? "").split(/(?<=\.)\s+/).slice(0, 2).join(" ") || "No note.",
    )}</p>
  </div>
</div>
`;

writeFileSync(OUT, html);
const st = statSync(OUT);
console.log(`Wrote    ${OUT} (${st.size} bytes)`);
console.log(`Week     ${plan.week_number}  ${plan.starts_on}..${plan.ends_on}`);
console.log(`Sessions ${sessions.map((s) => `${s.dow}${s.status === "completed" ? "*" : ""}`).join(" ")}`);
