"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import {
  defaultSelection,
  groupLabel,
  groupWeek,
  subtitle,
  theme,
  type DayCell,
  type DayState,
} from "@/lib/lift/week";
import { WeightInput } from "@/components/weight-input";
import { DailyLog } from "@/components/daily-log";
import { skipDay, unskipDay } from "@/app/actions";

/**
 * The Lift screen: a week strip, one detail card, and the week grouped by state.
 *
 * Built from the reviewed mockup. Two things it fixes over the old screen, both reported
 * from real use: the week needed to be legible without scrolling, and there must be exactly
 * one detail surface — the old version had a hero pinned to today sitting above rows that
 * expanded a different day, so the screen showed two days as though both were current.
 *
 * The mockup used hidden radios because a static file has no state. Here the selection is
 * state, which is simpler and makes the strip and the lists two controls over one value.
 */

const PIP: Record<DayState, { colour: string; title: string }> = {
  done: { colour: "bg-moss", title: "done" },
  logged_no_sets: { colour: "bg-mist", title: "logged, no numbers" },
  planned: { colour: "bg-line", title: "planned" },
  skipped: { colour: "bg-steel", title: "skipped on purpose" },
  missed: { colour: "bg-clay", title: "not done" },
  rest: { colour: "bg-transparent", title: "rest" },
  free: { colour: "bg-transparent", title: "nothing scheduled" },
};

const GROUP_COLOUR: Record<string, string> = {
  Chest: "bg-mist",
  Back: "bg-mist",
  Shoulders: "bg-sage",
  Legs: "bg-clay",
  Biceps: "bg-moss",
  Triceps: "bg-moss",
  Core: "bg-steel",
};

export function LiftWeek({
  week,
  today,
  weekNumber,
  firstName,
  checkin,
  weekNote,
  weight,
  daily,
}: {
  week: DayCell[];
  today: string;
  weekNumber: number;
  firstName: string;
  /** The coach's note for this week. Null before a plan is committed. */
  weekNote: string | null;
  /** Null when the check-in day is not in this week. */
  checkin: { label: string; sub: string; due: boolean } | null;
  weight: { todayLbs: number | null; previousLbs: number | null; previousDate: string | null };
  /**
   * Everything the daily log needs, keyed by date.
   *
   * Keyed rather than pre-selected because the selection lives in this component: the
   * previous version was handed today's values once, so changing the day changed the
   * session card and left the nutrition row showing today.
   */
  daily: Omit<
    React.ComponentProps<typeof DailyLog>,
    "protein" | "calories" | "activities" | "date" | "todayIso" | "editable"
  > & {
    byDate: Record<
      string,
      {
        protein: React.ComponentProps<typeof DailyLog>["protein"];
        calories: React.ComponentProps<typeof DailyLog>["calories"];
        activities: React.ComponentProps<typeof DailyLog>["activities"];
      }
    >;
  };
}) {
  const [selected, setSelected] = useState(() => defaultSelection(week, today));
  const cell = week.find((c) => c.date === selected) ?? week[0];
  const groups = groupWeek(week, today);

  return (
    <div className="flex flex-col gap-4">
      <header className="flex items-baseline justify-between">
        <span className="font-mono text-[11px] font-bold uppercase tracking-[0.16em] text-steel">
          {firstName}
        </span>
        <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-steel">
          Week {weekNumber}
        </span>
      </header>

      {/* The whole week in one row, so what is coming needs no scrolling. */}
      <div className="grid grid-cols-7 gap-1">
        {week.map((c) => {
          const bare = c.state === "free";
          const isSel = c.date === selected;
          return (
            <button
              key={c.date}
              type="button"
              onClick={() => setSelected(c.date)}
              aria-current={c.isToday ? "date" : undefined}
              aria-pressed={isSel}
              title={PIP[c.state].title}
              className={`flex flex-col items-center gap-1 rounded-[10px] border py-1.5 ${
                isSel
                  ? "border-sage bg-surface-2"
                  : c.isToday
                    ? "border-sage/50 bg-card"
                    : bare
                      ? "border-transparent bg-transparent"
                      : "border-transparent bg-card"
              } ${c.isCheckin ? "ring-1 ring-inset ring-clay/70" : ""}`}
            >
              <span className="font-mono text-[9px] uppercase tracking-[0.08em] text-steel">
                {c.dowLabel}
              </span>
              <span
                className={`font-mono text-[12px] tabular-nums ${
                  bare ? "text-steel" : "text-bone"
                }`}
              >
                {c.date.slice(8)}
              </span>
              <span className={`h-[3px] w-4 rounded-sm ${PIP[c.state].colour}`} />
            </button>
          );
        })}
      </div>

      {checkin && (
        <div
          className={`flex items-center gap-3 rounded-[12px] border px-3 py-2.5 ${
            checkin.due ? "border-clay bg-card" : "border-line bg-card"
          }`}
        >
          <span className="min-w-0">
            <span
              className={`block text-[13px] font-semibold leading-snug ${
                checkin.due ? "text-bone" : "text-muted"
              }`}
            >
              {checkin.label}
            </span>
            <span className="font-mono text-[10px] uppercase tracking-[0.08em] text-steel">
              {checkin.sub}
            </span>
          </span>
          {/* No button until it is actually due: before then there is nothing behind it. */}
          {checkin.due && (
            <Link
              href="/plan"
              className="ml-auto shrink-0 rounded-full border border-clay px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.1em] text-clay"
            >
              Start check-in
            </Link>
          )}
        </div>
      )}

      <FocusCard cell={cell} today={today} />

      <WeekNote text={weekNote} />

      {/*
        Weight only on today, deliberately.
        
        It is one number asked for once a day — a morning weigh-in — and `logWeight` has no
        date to write to. Showing "today's weight" under Saturday's card would be a control
        that lies about what it does, so it is absent instead.
      */}
      {cell.isToday && (
        <WeightInput
          todayLbs={weight.todayLbs}
          previousLbs={weight.previousLbs}
          previousDate={weight.previousDate}
        />
      )}

      {/*
        Protein, calories and anything physical, for the day that is selected.

        `key` is what makes it follow the selection: the component seeds its buttons from
        its props on mount, so without a new key React keeps the previous day's state and
        the row silently reports the wrong day.
      */}
      <DailyLog
        key={cell.date}
        proteinTarget={daily.proteinTarget}
        calorieTarget={daily.calorieTarget}
        dayType={daily.dayType}
        date={cell.date}
        todayIso={today}
        editable={cell.date <= today}
        protein={daily.byDate[cell.date]?.protein ?? null}
        calories={daily.byDate[cell.date]?.calories ?? null}
        activities={daily.byDate[cell.date]?.activities ?? []}
      />

      {groups.map((g) => (
        <div key={g.label} className="flex flex-col gap-1.5">
          <span className="font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-steel">
            {g.label}
            {g.rows.length > 1 && <span className="ml-1.5 text-line">{g.rows.length}</span>}
          </span>
          {g.rows.map((c) => (
            <DayRow
              key={c.date}
              cell={c}
              selected={c.date === selected}
              onSelect={() => setSelected(c.date)}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

/**
 * The single detail card.
 *
 * Sage when the selected day is today, so today keeps its prominence without the layout
 * having to special-case it. Four shapes, because a day is not always a prescription.
 */
/**
 * The coach's reasoning for the week, collapsed.
 *
 * It lived only on the Plan tab, which is the half of that tab's redundancy nobody
 * noticed: the session list was duplicated, this was not available anywhere else. It is
 * the paragraph that explains why the week looks the way it does, so it belongs on the
 * screen that gets opened every day — but collapsed, because it is read once a week and
 * this screen's job is getting from the door to the first set.
 */
function WeekNote({ text }: { text: string | null }) {
  if (!text?.trim()) return null;
  const paragraphs = text
    .split(/\n{2,}|(?<=\.)\s{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  return (
    <details className="group rounded-[16px] border border-line bg-card">
      {/* Same iOS fix as the Review rows: a summary with `display: flex` does not toggle
          on a phone, so the flex row is a child and the summary keeps its own display. */}
      <summary className="disclosure px-3.5 py-3">
        <span className="flex items-center gap-2">
        <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-moss">
          Why this week looks like this
        </span>
        <span className="ml-auto font-mono text-[10px] text-steel group-open:hidden">
          Read
        </span>
        <span className="ml-auto hidden font-mono text-[10px] text-steel group-open:inline">
          Hide
        </span>
        </span>
      </summary>
      <div className="flex flex-col gap-2.5 px-3.5 pb-3.5">
        {paragraphs.map((p, i) => (
          <p key={i} className="text-[13px] leading-relaxed text-muted">
            {p}
          </p>
        ))}
      </div>
    </details>
  );
}

function FocusCard({ cell, today }: { cell: DayCell; today: string }) {
  const p = cell.planned;
  const a = cell.actual;
  const sage = cell.isToday;

  const when = cell.isToday
    ? "today"
    : `${cell.dowLabel} · ${cell.date < today ? "past" : "upcoming"}`;

  const shell = sage
    ? "rounded-[18px] bg-sage p-4 text-ink"
    : "rounded-[18px] border border-line bg-card p-4 text-bone";
  const tag = sage ? "text-ink/55" : "text-steel";
  const why = sage ? "text-ink/75" : "text-muted";
  const cta = sage
    ? "bg-ink text-sage"
    : "bg-sage text-ink";

  if (!p && !a) {
    return (
      <div className={`${shell} flex flex-col gap-2.5 border-dashed`}>
        <span className={`font-mono text-[9.5px] font-bold uppercase tracking-[0.14em] ${tag}`}>
          {when}
        </span>
        <h1 className="font-display text-[22px] font-semibold uppercase leading-none tracking-[-0.02em]">
          Nothing scheduled
        </h1>
        <p className={`text-[13px] leading-snug ${why}`}>
          {cell.date < today
            ? "No session was planned and none was logged. If you trained anyway it can still be added."
            : "Not a training day this week. Still a good day to log your weight."}
        </p>
      </div>
    );
  }

  if (p?.isRest && !a) {
    return (
      <div className={`${shell} flex flex-col gap-2.5`}>
        <span className={`font-mono text-[9.5px] font-bold uppercase tracking-[0.14em] ${tag}`}>
          {when} · rest
        </span>
        <h1 className="font-display text-[22px] font-semibold uppercase leading-none tracking-[-0.02em]">
          Rest day
        </h1>
        <p className={`text-[13px] leading-snug ${why}`}>
          {subtitle(p.name) || p.headline || "Deliberate, not a missed session."}
        </p>
      </div>
    );
  }

  const title = p ? theme(p.name) : (a?.name ?? "Session");

  return (
    <div className={`${shell} flex flex-col gap-2.5`}>
      <span className={`font-mono text-[9.5px] font-bold uppercase tracking-[0.14em] ${tag}`}>
        {when}
        {a?.status === "completed" && ` · done${a.minutes ? ` in ${a.minutes} min` : ""}`}
        {cell.state === "missed" && " · not done"}
      </span>
      <div>
        <h1 className="font-display text-[26px] font-semibold uppercase leading-none tracking-[-0.03em]">
          {title}
        </h1>
        <div className={`mt-1.5 flex flex-wrap gap-3 font-mono text-[10.5px] uppercase tracking-[0.06em] ${tag}`}>
          <span>{p ? groupLabel(p.groups) : "unplanned"}</span>
          {p && !p.isRest && <span>{p.budget} min</span>}
          {p && <span>{p.exercises.length} lifts</span>}
          {a?.sets ? <span>{a.sets} sets logged</span> : null}
        </div>
      </div>

      <p className={`text-[13px] leading-snug ${why}`}>
        {p
          ? subtitle(p.name) || p.headline
          : a?.attendanceOnly
            ? "You trained, but the numbers did not get logged — it counts for consistency, not progression."
            : "A session the plan did not prescribe."}
      </p>

      {p && !p.isRest && p.exercises.length > 0 && (
        <div className="flex flex-col">
          {p.exercises.map((e, i) => (
            <div
              key={`${e.name}-${i}`}
              className={`flex items-baseline gap-2.5 py-1.5 ${
                i > 0 ? (sage ? "border-t border-ink/10" : "border-t border-line-2") : ""
              }`}
            >
              <span className={`h-3.5 w-[3px] shrink-0 rounded-sm ${GROUP_COLOUR[e.group] ?? "bg-line"}`} />
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-semibold leading-tight">{e.name}</span>
                <span className={`font-mono text-[10px] ${tag}`}>
                  {e.sets} × {e.reps} · rest {e.restSec}s
                  {e.tag ? ` · ${e.tag}` : ""}
                </span>
              </span>
              <span className="shrink-0 font-mono text-[13px] tabular-nums">
                {e.weight === null ? "find it" : e.weight}
              </span>
            </div>
          ))}
        </div>
      )}

      {cell.state === "skipped" ? (
        <SkipRow cell={cell} skipped />
      ) : (
        <>
          <Link
            href={`/session/${cell.date}`}
            className={`rounded-full px-4 py-3 text-center font-sans text-[13px] font-bold uppercase tracking-[0.1em] ${cta}`}
          >
            {a ? "See the recap" : cell.isToday ? "Start" : "Do this today"}
          </Link>
          {/* Only offered for a day with nothing logged against it. The database refuses a
              skip on a trained day, and offering a control that will be refused is worse
              than not offering it. */}
          {!a && p && !p.isRest && <SkipRow cell={cell} skipped={false} />}
        </>
      )}

      {!a && !cell.isToday && p && !p.isRest && (
        <p className={`border-l-2 border-clay pl-2.5 text-[12px] leading-snug ${why}`}>
          Starting it today files it under today, not {cell.dowLabel} — the prescription
          stays as written and the session records when you actually did it.
        </p>
      )}
    </div>
  );
}

/**
 * Skip, and undo it.
 *
 * The reason this exists: a prescribed day that did not happen had no resolution. It sat
 * pending forever, the week could not be closed, and the coach could not tell a decision
 * from a day the user cannot be relied on for — which are opposite signals. One says
 * "respect this", the other says "stop scheduling it here".
 *
 * The reason is optional and free text. A skip with a reason is a coaching input; a skip
 * without one is still better than silence.
 */
function SkipRow({ cell, skipped }: { cell: DayCell; skipped: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (fn: () => Promise<{ ok: boolean; error?: string }>) => {
    setBusy(true);
    setError(null);
    const res = await fn();
    setBusy(false);
    if (!res.ok) {
      setError(res.error ?? "That did not work.");
      return;
    }
    setOpen(false);
    setReason("");
    router.refresh();
  };

  if (skipped) {
    return (
      <div className="flex flex-col gap-1.5">
        <p className="text-[12.5px] leading-snug text-muted">
          Skipped on purpose
          {cell.planned?.skipReason ? ` — ${cell.planned.skipReason}` : ""}. The coach is
          told it was a decision, not a day you keep missing.
        </p>
        <button
          type="button"
          disabled={busy}
          onClick={() => run(() => unskipDay(cell.date))}
          className="min-h-[44px] rounded-full border border-line px-4 font-sans text-[12px] font-bold uppercase tracking-[0.08em] text-muted disabled:opacity-60"
        >
          {busy ? "Undoing…" : "Put it back"}
        </button>
        {error && <p className="text-[12px] leading-snug text-alert">{error}</p>}
      </div>
    );
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="min-h-[44px] rounded-full border border-line px-4 font-sans text-[12px] font-bold uppercase tracking-[0.08em] text-muted"
      >
        Skip this day
      </button>
    );
  }

  return (
    <div className="flex flex-col gap-1.5 rounded-[12px] border border-line bg-card-2 p-2.5">
      <label className="font-mono text-[9.5px] uppercase tracking-[0.12em] text-steel">
        Why, if you want to say
      </label>
      <input
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder="Travelling. Shoulder sore."
        className="w-full rounded-[10px] border border-line bg-ink px-2.5 py-2 text-[13px] text-bone placeholder:text-steel/70"
      />
      <div className="flex gap-1.5">
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="min-h-[44px] flex-1 rounded-full border border-line px-3 font-sans text-[12px] font-bold uppercase tracking-[0.08em] text-muted"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => run(() => skipDay(cell.date, reason))}
          className="min-h-[44px] flex-[1.4] rounded-full bg-clay px-3 font-sans text-[12px] font-bold uppercase tracking-[0.08em] text-ink disabled:opacity-60"
        >
          {busy ? "Skipping…" : "Skip it"}
        </button>
      </div>
      {error && <p className="text-[12px] leading-snug text-alert">{error}</p>}
    </div>
  );
}

/** One line in the week list. Moves the detail card; carries no detail of its own. */
function DayRow({
  cell,
  selected,
  onSelect,
}: {
  cell: DayCell;
  selected: boolean;
  onSelect: () => void;
}) {
  const p = cell.planned;
  const a = cell.actual;
  const chips = p?.isRest
    ? [{ label: "rest", colour: "bg-steel" }]
    : p
      ? Object.entries(p.groups)
          .sort((x, y) => y[1] - x[1])
          .map(([g, n]) => ({ label: `${g} ${n}`, colour: GROUP_COLOUR[g] ?? "bg-line" }))
      : a
        ? [{ label: "unplanned", colour: "bg-mist" }]
        : [{ label: "free", colour: "bg-line" }];

  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={`grid grid-cols-[38px_1fr_auto] items-center gap-2.5 rounded-[14px] border px-3 py-2.5 text-left ${
        selected ? "border-sage bg-surface-2" : "border-line bg-card"
      }`}
    >
      <span className="flex flex-col">
        <span className="font-mono text-[12px] font-semibold leading-none text-bone">
          {cell.dowLabel}
        </span>
        <span className="font-mono text-[9px] text-steel">{cell.date.slice(5)}</span>
      </span>

      <span className="min-w-0">
        <span
          className={`block truncate text-[14px] font-semibold leading-tight ${
            cell.state === "free" ? "text-muted" : "text-bone"
          }`}
        >
          {p ? theme(p.name) : (a?.name ?? "Nothing scheduled")}
        </span>
        <span className="mt-1 flex flex-wrap items-center gap-1">
          {chips.map((c) => (
            <span
              key={c.label}
              className={`rounded-sm px-1 py-px font-mono text-[8.5px] uppercase tracking-[0.08em] text-ink ${c.colour}`}
            >
              {c.label}
            </span>
          ))}
        </span>
      </span>

      <span className="text-right font-mono text-[11px] text-steel">
        {p && !p.isRest ? `${p.budget}m` : a?.minutes ? `${a.minutes}m` : "—"}
        {cell.state === "done" && (
          <span className="block font-mono text-[9px] uppercase tracking-[0.1em] text-moss">
            done
          </span>
        )}
        {cell.state === "logged_no_sets" && (
          <span className="block font-mono text-[9px] uppercase tracking-[0.1em] text-mist">
            no numbers
          </span>
        )}
        {cell.state === "missed" && (
          <span className="block font-mono text-[9px] uppercase tracking-[0.1em] text-clay">
            not done
          </span>
        )}
      </span>
    </button>
  );
}
