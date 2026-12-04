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
    // By date range, not by planned_session_id: a session done outside the plan is
    // exactly what a seven-day strip exists to surface, and keying on the plan hides it.
    .select("planned_session_id, date, session_name, status, data_quality, active_ms, set_logs(id)")
    .eq("user_id", USER)
    .order("date"),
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

type Session = (typeof sessions)[number];

/*
 * The calendar week, Monday to Sunday, containing the plan.
 *
 * Seven cells rather than only the days the plan covers. This week is a four-day mid-week
 * replan, and the plan's own range hides the fact that a session was done on the Wednesday
 * before it started — which is precisely the thing a week overview should show. Each day
 * carries whatever exists for it: a prescription, a session, both, or neither.
 *
 * Weekdays come from the dates themselves. An earlier version walked seven days from the
 * plan's start and labelled them Mon to Sun from a fixed array, which labelled a Thursday
 * as Monday and put today's outline on the wrong cell.
 */
const DOW_FROM_DATE = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const CHECKIN_DOW = (profile?.checkin_dow ?? 7) as number;
const isoDow = (d: Date) => (d.getUTCDay() === 0 ? 7 : d.getUTCDay());

type DayCell = {
  date: string;
  dow: string;
  isToday: boolean;
  isCheckin: boolean;
  /** The prescription for the day, if the plan covers it. */
  planned: Session | null;
  /** What was actually done, including sessions the plan never prescribed. */
  actual: {
    name: string;
    status: string;
    sets: number;
    minutes: number | null;
    attendanceOnly: boolean;
    unplanned: boolean;
  } | null;
};

const WEEK: DayCell[] = (() => {
  const first = new Date(`${plan.starts_on}T00:00:00Z`);
  // Back up to the Monday of that week.
  first.setUTCDate(first.getUTCDate() - (isoDow(first) - 1));
  const out: DayCell[] = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(first);
    d.setUTCDate(d.getUTCDate() + i);
    const date = d.toISOString().slice(0, 10);
    const planned = sessions.find((x) => x.date === date) ?? null;
    /* eslint-disable @typescript-eslint/no-explicit-any */
    const row = ((done ?? []) as any[]).find((x) => x.date === date);
    /* eslint-enable @typescript-eslint/no-explicit-any */
    out.push({
      date,
      dow: DOW_FROM_DATE[d.getUTCDay()],
      isToday: date === TODAY,
      isCheckin: isoDow(d) === CHECKIN_DOW,
      planned,
      actual: row
        ? {
            name: row.session_name ?? "Session",
            status: row.status,
            sets: row.set_logs?.length ?? 0,
            minutes: row.active_ms ? Math.round(Number(row.active_ms) / 60000) : null,
            attendanceOnly: row.data_quality === "attendance_only",
            unplanned: !row.planned_session_id,
          }
        : null,
    });
  }
  return out;
})();

/** Pip colour by what the day actually is, which is five states rather than two. */
function pipFor(c: DayCell): { colour: string; title: string } {
  if (c.actual?.status === "completed" && !c.actual.attendanceOnly) {
    return { colour: "var(--moss)", title: "done" };
  }
  if (c.actual?.attendanceOnly) return { colour: "var(--mist)", title: "logged, no numbers" };
  if (c.planned?.isRest) return { colour: "transparent", title: "rest" };
  if (c.planned) return { colour: "var(--line)", title: "planned" };
  return { colour: "transparent", title: "nothing" };
}

/*
 * Every day is openable, including the ones with nothing on them.
 *
 * They were inert before, dimmed to show there was nothing to see, and the first question
 * asked of the strip was why Monday and Tuesday could not be tapped. A control that does
 * nothing when pressed reads as broken, not as empty — an empty day has to say it is
 * empty, which it cannot do if it refuses to open.
 *
 * It also answers an older request directly: a day with no session should still have
 * something to log, which is where an unplanned session or an activity goes.
 */
/*
 * Every day is selectable, and there is exactly ONE detail card.
 *
 * The previous version had two detail surfaces at once: a hero fixed to today, and day
 * rows that expanded in place lower down. Selecting Sunday expanded Sunday while the hero
 * still showed Friday, so the screen presented two different days as though both were
 * current. Fairly called confusing.
 *
 * So the hero IS the selected day. One card under the strip, driven by the chips, starting
 * on today — which keeps today prominent without making it a special case the rest of the
 * interface has to work around. The lists below become navigation: one line each, and
 * tapping one moves the same card instead of opening a second copy of the information.
 */
const OPENABLE = WEEK.map((c) => c.date);

const TODAY_CELL = WEEK.find((c) => c.isToday) ?? null;
const DEFAULT_OPEN = TODAY_CELL?.date ?? WEEK[0].date;

/*
 * The check-in reminder.
 *
 * This is the first screen the app opens on, so the weekly ritual belongs here — it is
 * the thing that produces next week's plan, and nothing currently reminds anyone it is
 * due. Deliberately quiet until it is actually due: a call to action that shouts two days
 * early is one you learn to ignore, which is how the nutrition ask failed.
 */
const CHECKIN = (() => {
  const cell = WEEK.find((c) => c.isCheckin);
  if (!cell) return null;
  const days = Math.round(
    (new Date(`${cell.date}T00:00:00Z`).getTime() - new Date(`${TODAY}T00:00:00Z`).getTime()) /
      86_400_000,
  );
  /*
   * No button before the day, deliberately.
   *
   * The first version put a "Remind me" pill here and it was asked, fairly, what it would
   * actually do — the answer being nothing: there is no mail service, no scheduler, and no
   * service worker, so a web app cannot notify anyone. A control with nothing behind it is
   * exactly what was objected to on the nutrition card, and shipping one here would be the
   * same mistake with a different label.
   *
   * So until it is due the row is information and reads as information. The button appears
   * on the day, and it has somewhere real to go: /plan already generates the week.
   *
   * A real reminder is a separate piece of work. An .ics download is the honest first
   * version — no backend, works on desktop and phone, and it connects to the
   * add-to-calendar idea already on the list. Email needs a service plus a scheduler; web
   * push needs a service worker and, on iOS, the site installed to the home screen.
   */
  if (days > 0) {
    return {
      label: `Check in ${cell.dow}`,
      sub: `${days} day${days === 1 ? "" : "s"} away · builds week ${plan.week_number + 1}`,
      cta: null,
    };
  }
  return {
    label: days === 0 ? `Check in today` : `Check-in is ${-days} day${-days === 1 ? "" : "s"} overdue`,
    sub: `Builds week ${plan.week_number + 1} from what you logged`,
    cta: "Start check-in",
  };
})();

/**
 * One day: a label the strip can also open, plus its body.
 *
 * Four shapes, because a day is not always a prescription. It can be a prescription not
 * yet done, a prescription done, a session the plan never prescribed — this week's
 * Wednesday — or a rest day. The previous version only handled the first two, which is
 * why an unplanned session was invisible.
 */
/**
 * The one detail card, rendered once per day with only the selected one visible.
 *
 * Sage when the day is today, so today keeps its prominence without the layout having to
 * special-case it. Four shapes, because a day is not always a prescription: planned and
 * not done, planned and done, a session the plan never prescribed, or nothing at all.
 */
function focusCard(c: DayCell): string {
  const p = c.planned;
  const a = c.actual;
  const done = a?.status === "completed" && !a.attendanceOnly;
  const missed = !a && p && !p.isRest && c.date < TODAY;
  const tone = c.isToday ? "hero" : "focus";

  const when = c.isToday
    ? "today"
    : c.date < TODAY
      ? `${esc(c.dow)} · past`
      : `${esc(c.dow)} · upcoming`;

  // Nothing prescribed, nothing logged.
  if (!p && !a) {
    return `<div class="card-${c.date} ${tone} bare">
    <span class="tag">${when}</span>
    <h1>Nothing scheduled</h1>
    <p class="why">${
      c.date < TODAY
        ? "No session was planned and none was logged. If you trained anyway it can still be added."
        : "Not a training day this week. Still a good day to log a walk or your weight."
    }</p>
    <div class="acts">
      <a class="act" href="#">Log a session</a>
      <a class="act" href="#">Log sport or a walk</a>
    </div>
  </div>`;
  }

  // A rest day.
  if (p?.isRest && !a) {
    return `<div class="card-${c.date} ${tone} bare">
    <span class="tag">${when} · rest</span>
    <h1>Rest day</h1>
    <p class="why">${esc(subtitle(p.name) || p.headline)}</p>
    <div class="acts">
      <a class="act" href="#">Log sport or a walk</a>
      <a class="act" href="#">Pull a session forward</a>
    </div>
  </div>`;
  }

  const title = p ? theme(p.name) : (a?.name ?? "Session");
  const groups = p ? groupLabel(p.groups) : "unplanned";

  return `<div class="card-${c.date} ${tone}">
    <span class="tag">${when}${
      done ? ` · done${a.minutes ? ` in ${a.minutes} min` : ""}` : missed ? " · not done" : ""
    }</span>
    <h1>${esc(title)}</h1>
    <span class="meta">
      <span>${esc(groups)}</span>
      ${p && !p.isRest ? `<span>${p.budget} min</span>` : ""}
      ${p ? `<span>${p.exercises.length} lifts</span>` : ""}
      ${a?.sets ? `<span>${a.sets} sets logged</span>` : ""}
    </span>
    <p class="why">${esc(
      p
        ? subtitle(p.name) || p.headline
        : a?.attendanceOnly
          ? "You trained, but the numbers did not get logged — it counts for consistency, not progression."
          : "A session the plan did not prescribe.",
    )}</p>
    ${
      p && !p.isRest
        ? `<div class="exlist">${p.exercises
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
            .join("")}</div>`
        : ""
    }
    ${
      a
        ? `<a class="go" href="#">See the recap</a>`
        : c.isToday
          ? `<a class="go" href="#">Start</a>`
          : `<a class="go" href="#">Do this today</a>`
    }
    ${
      !a && !c.isToday && p && !p.isRest
        ? `<p class="flag">Files under today, not ${esc(
            c.dow,
          )} — the prescription stays as written and the session records when you actually did it.</p>`
        : ""
    }
  </div>`;
}

/** One line in the week list. Selects the focus card; carries no detail of its own. */
function dayRow(c: DayCell): string {
  const p = c.planned;
  const a = c.actual;
  const done = a?.status === "completed" && !a.attendanceOnly;
  const missed = !a && p && !p.isRest && c.date < TODAY;
  const chips = p?.isRest
    ? '<span class="gp" style="background:var(--steel)">rest</span>'
    : p
      ? Object.entries(p.groups)
          .sort((x, y) => y[1] - x[1])
          .map(
            ([g, n]) =>
              `<span class="gp" style="background:${GROUP_COLOUR[g] ?? "var(--line)"}">${esc(g)} ${n}</span>`,
          )
          .join("")
      : a
        ? '<span class="gp" style="background:var(--mist)">unplanned</span>'
        : '<span class="gp" style="background:var(--line);color:var(--muted)">free</span>';

  return `<label class="day r-${c.date}" for="sel-${c.date}">
      <span class="when"><b>${esc(c.dow)}</b><span>${esc(c.date.slice(5))}</span></span>
      <span class="what">
        <b${!p && !a ? ' style="color:var(--muted)"' : ""}>${esc(
          p ? theme(p.name) : (a?.name ?? "Nothing scheduled"),
        )}</b>
        <span class="groups">${chips}</span>
      </span>
      <span class="dur">
        ${p && !p.isRest ? `${p.budget}m` : a?.minutes ? `${a.minutes}m` : "—"}
        ${
          done
            ? `<span class="doneflag">done</span>`
            : a?.attendanceOnly
              ? '<span class="doneflag" style="color:var(--mist)">no numbers</span>'
              : missed
                ? '<span class="doneflag" style="color:var(--clay)">not done</span>'
                : ""
        }
      </span>
    </label>`;
}

/*
 * Three groups over the whole calendar week, today included.
 *
 * Today is in the list now rather than being lifted out into a hero, because the hero is
 * the selection and no longer belongs to today specifically. Every chip therefore has a
 * matching row, and every row has a matching card.
 */
const GROUPS = [
  {
    label: "Up next",
    rows: WEEK.filter((c) => c.date >= TODAY && c.planned && !c.actual),
  },
  {
    label: "Missed — still doable today",
    rows: WEEK.filter((c) => c.date < TODAY && c.planned && !c.planned.isRest && !c.actual),
  },
  {
    label: "Done this week",
    rows: WEEK.filter((c) => c.actual),
  },
  {
    label: "Free days",
    rows: WEEK.filter((c) => !c.planned && !c.actual),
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
  .strip{display:grid;grid-template-columns:repeat(7,1fr);gap:4px;margin-top:16px}
  .d{display:flex;flex-direction:column;align-items:center;gap:4px;padding:7px 0 6px;
     border-radius:10px;border:1px solid transparent;background:var(--surface);
     text-decoration:none;color:inherit}
  .d.today{border-color:var(--sage);background:var(--surface-2)}
  /* Nothing planned and nothing logged. Still tappable — it opens a card that says so —
     but quieter, so the week's shape still reads at a glance. */
  .d.bare{background:transparent}
  .d.bare .dd{color:var(--steel)}
  .dl{font-family:var(--mono);font-size:9px;letter-spacing:.08em;text-transform:uppercase;
      color:var(--steel)}
  .dd{font-family:var(--mono);font-size:12px;font-variant-numeric:tabular-nums}
  /* Colour is set inline from pipFor(), which has five states, not two. */
  .pip{width:16px;height:3px;border-radius:2px}
  /* Check-in day: a ring rather than another colour, so it reads as a different kind of
     thing from a training day rather than a fourth training state. */
  .d.checkin{box-shadow:inset 0 0 0 1px var(--clay)}
  .ci{display:flex;align-items:center;gap:9px;margin-top:10px;padding:10px 12px;
      border:1px solid var(--clay);border-radius:12px;background:var(--surface);
      text-decoration:none;color:inherit}
  .ci b{font-size:13px;font-weight:600;line-height:1.25;display:block}
  .ci span{font-family:var(--mono);font-size:10px;letter-spacing:.08em;
           text-transform:uppercase;color:var(--steel)}
  /* Not yet due: information, not a control. Dimmer border and no pointer affordance. */
  .ci.quiet{border-color:var(--line)}
  .ci.quiet b{color:var(--muted)}
  .ci .pill{margin-left:auto;border:1px solid var(--clay);border-radius:999px;
            padding:6px 11px;font-family:var(--mono);font-size:10px;letter-spacing:.1em;
            text-transform:uppercase;color:var(--clay);white-space:nowrap}

  /* ---- the one detail card ---- */
  .hero,.focus{display:none;margin-top:14px;border-radius:18px;padding:16px 16px 14px;
               flex-direction:column;gap:10px}
  .hero{background:var(--sage);color:var(--ink)}
  .focus{background:var(--surface);border:1px solid var(--line);color:var(--bone)}
  /* A free or rest day is not a workout: smaller heading, no exercise list to anchor it. */
  .hero.bare h1,.focus.bare h1{font-size:22px}
  .focus.bare{border-style:dashed}
  .hero .tag,.focus .tag{font-family:var(--mono);font-size:9.5px;font-weight:700;
             letter-spacing:.14em;text-transform:uppercase}
  .hero .tag{color:rgba(12,16,20,.55)}
  .focus .tag{color:var(--steel)}
  .hero h1,.focus h1{margin:0;font-size:27px;line-height:1.02;letter-spacing:-.03em;
           text-transform:uppercase;font-weight:600}
  .hero .why{font-size:13px;line-height:1.4;color:rgba(12,16,20,.78)}
  .focus .why{font-size:13px;line-height:1.4;color:var(--muted)}
  .hero .meta,.focus .meta{display:flex;gap:12px;flex-wrap:wrap;font-family:var(--mono);
              font-size:10.5px;letter-spacing:.06em;text-transform:uppercase}
  .hero .meta{color:rgba(12,16,20,.6)}
  .focus .meta{color:var(--steel)}
  .exlist{display:flex;flex-direction:column;gap:0}
  .hero .exlist .ex{border-bottom-color:rgba(12,16,20,.12)}
  .hero .ex .sub,.hero .dur{color:rgba(12,16,20,.6)}
  .go{display:block;border-radius:999px;padding:13px;text-align:center;
      font-size:13.5px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;
      text-decoration:none}
  .hero .go{background:var(--ink);color:var(--sage)}
  .focus .go{background:var(--sage);color:var(--ink)}
  .hero .flag{border-left-color:rgba(12,16,20,.3);color:rgba(12,16,20,.7)}
  .hero .act{border-color:rgba(12,16,20,.25);color:rgba(12,16,20,.75)}

  /* ---- the rest of the week, one line each until tapped ---- */
  h2{font-family:var(--mono);font-size:10px;font-weight:700;letter-spacing:.16em;
     text-transform:uppercase;color:var(--steel);margin:24px 0 8px}
  .dsel{position:absolute;opacity:0;pointer-events:none}
  label.day{display:grid;grid-template-columns:38px 1fr auto;gap:11px;align-items:center;
            padding:11px 13px;cursor:pointer;background:var(--surface);
            border:1px solid var(--line);border-radius:14px;margin-bottom:6px}
  ${OPENABLE.map(
    (d) =>
      `.wrap:has(#sel-${d}:checked) .card-${d}{display:flex}\n` +
      `  .wrap:has(#sel-${d}:checked) .r-${d}{border-color:var(--sage);background:var(--surface-2)}\n` +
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
  ${OPENABLE.map(
    (d) =>
      `<input type="radio" name="day" id="sel-${d}" class="dsel"${
        d === DEFAULT_OPEN ? " checked" : ""
      }>`,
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
    ${WEEK.map((c) => {
      const pip = pipFor(c);
      const bare = !c.planned && !c.actual;
      const cls = `d c-${c.date}${c.isToday ? " today" : ""}${
        c.isCheckin ? " checkin" : ""
      }${bare ? " bare" : ""}`;
      const inner = `
      <span class="dl">${esc(c.dow)}</span>
      <span class="dd">${esc(c.date.slice(8))}</span>
      <span class="pip" style="background:${pip.colour}" title="${esc(pip.title)}"></span>`;
      // Today is the hero below, so its chip marks the current day rather than opening.
      return c.isToday
        ? `<span class="${cls}" aria-current="date">${inner}
    </span>`
        : `<label class="${cls}" for="sel-${c.date}">${inner}
    </label>`;
    }).join("\n    ")}
  </div>

  ${CHECKIN
    ? CHECKIN.cta
      ? `<a class="ci" href="#">
    <span>
      <b>${esc(CHECKIN.label)}</b>
      <span>${esc(CHECKIN.sub)}</span>
    </span>
    <span class="pill">${esc(CHECKIN.cta)}</span>
  </a>`
      : `<div class="ci quiet">
    <span>
      <b>${esc(CHECKIN.label)}</b>
      <span>${esc(CHECKIN.sub)}</span>
    </span>
  </div>`
    : ""}

  <!--
    One detail card. Seven are rendered, one is shown, and which one is decided by the
    strip. Replaces a hero pinned to today sitting above rows that expanded a different
    day — two surfaces claiming to be the current view at the same time.
  -->
  ${WEEK.map(focusCard).join("\n  ")}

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
