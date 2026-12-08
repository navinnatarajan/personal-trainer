"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { logActivity, logNutrition } from "@/app/actions";
import {
  calorieOptions,
  proteinOptions,
  type CalorieBucket,
  type ProteinBucket,
} from "@/lib/nutrition/buckets";

/**
 * Protein, calories and anything physical, on the screen the app opens on.
 *
 * Every label carries its range in grams or kcal, never a percentage: a button reading
 * "80%" makes the user work out 80% of 190 while holding a plate. The thresholds come from
 * his own framing — against a 190 g target, 160 g is still a good day and 100 g is not.
 *
 * Buckets store as buckets. The dashboard will read "5 of 7 days at Solid or better", never
 * an average of invented midpoints.
 */
export function DailyLog({
  proteinTarget,
  calorieTarget,
  dayType,
  protein,
  calories,
  activities,
  date,
  todayIso,
  editable,
}: {
  proteinTarget: number | null;
  calorieTarget: number | null;
  /** Which target applies today, so the calorie ranges are the right ones. */
  dayType: "rest" | "gym" | "sport";
  protein: ProteinBucket | null;
  calories: CalorieBucket | null;
  activities: Array<{ kind: string; name: string; minutes: number | null }>;
  /** The day being logged. Taps write to this date, not to today. */
  date: string;
  /** The user's today, so the block can say when it is showing another day. */
  todayIso: string;
  /** False for a future day: there is no such thing as what you ate tomorrow. */
  editable: boolean;
}) {
  const router = useRouter();
  const isToday = date === todayIso;
  const dayLabel = new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
  /*
   * Seeded from the props, and the component is remounted when the date changes.
   *
   * `useState(protein)` reads the prop once, on mount — so selecting a different day left
   * the previous day's buckets showing, and there was no way for a new prop to replace
   * them. The caller passes `key={date}`, which is React's answer to "this is a different
   * thing now" and is why there is no effect here syncing state to props.
   */
  const [p, setP] = useState(protein);
  const [c, setC] = useState(calories);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [showActivity, setShowActivity] = useState(false);

  function tapProtein(bucket: ProteinBucket) {
    const next = p === bucket ? null : bucket;
    setP(next);
    setErr(null);
    start(async () => {
      const res = await logNutrition({ protein: next, date });
      if (!res.ok) {
        // Put the button back: leaving it selected would claim something was saved that
        // was not, and this is a screen people trust to be a record.
        setP(p);
        setErr(res.error ?? "That did not save.");
        return;
      }
      router.refresh();
    });
  }

  function tapCalories(bucket: CalorieBucket) {
    const next = c === bucket ? null : bucket;
    setC(next);
    setErr(null);
    start(async () => {
      const res = await logNutrition({ calories: next, date });
      if (!res.ok) {
        setC(c);
        setErr(res.error ?? "That did not save.");
        return;
      }
      router.refresh();
    });
  }

  // A future day cannot be logged, and offering controls that the server will refuse is
  // worse than not offering them.
  if (!editable) {
    return (
      <div className="flex flex-col gap-1 rounded-[16px] border border-line bg-card px-4 py-3.5">
        <span className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-steel">
          Protein, calories and activity
        </span>
        <span className="text-[12.5px] leading-relaxed text-muted">
          Logged on the day. Nothing to record for a day that has not happened yet.
        </span>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2.5 rounded-[16px] border border-line bg-card px-4 py-3.5">
      {/*
        Named, because this block follows the day strip now. Without the date on it, a row
        of selected buckets is indistinguishable from today's whichever day is open — which
        is exactly how the previous version misled.
      */}
      {!isToday && (
        <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-clay">
          Logging {dayLabel}
        </span>
      )}

      {proteinTarget !== null && (
        <>
          <span className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-steel">
            Protein · target {proteinTarget} g
          </span>
          <div className="grid grid-cols-2 gap-1.5">
            {proteinOptions(proteinTarget).map((o) => (
              <button
                key={o.bucket}
                type="button"
                onClick={() => tapProtein(o.bucket)}
                aria-pressed={p === o.bucket}
                disabled={pending}
                className={`rounded-[10px] border px-2.5 py-2 text-left disabled:opacity-60 ${
                  p === o.bucket
                    ? "border-sage bg-sage text-ink"
                    : "border-line bg-card-2 text-bone"
                }`}
              >
                <span className="block text-[13px] font-semibold leading-tight">
                  {o.label}
                </span>
                <span
                  className={`font-mono text-[10px] ${
                    p === o.bucket ? "text-ink/65" : "text-steel"
                  }`}
                >
                  {o.range}
                </span>
              </button>
            ))}
          </div>
        </>
      )}

      {calorieTarget !== null && (
        <>
          <span className="mt-1 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-steel">
            Calories · {dayType} day, target {calorieTarget}
          </span>
          <div className="grid grid-cols-3 gap-1.5">
            {calorieOptions(calorieTarget).map((o) => (
              <button
                key={o.bucket}
                type="button"
                onClick={() => tapCalories(o.bucket)}
                aria-pressed={c === o.bucket}
                disabled={pending}
                className={`rounded-[10px] border px-2 py-2 text-left disabled:opacity-60 ${
                  c === o.bucket
                    ? "border-sage bg-sage text-ink"
                    : "border-line bg-card-2 text-bone"
                }`}
              >
                <span className="block text-[12.5px] font-semibold leading-tight">
                  {o.label}
                </span>
                <span
                  className={`font-mono text-[9.5px] ${
                    c === o.bucket ? "text-ink/65" : "text-steel"
                  }`}
                >
                  {o.range}
                </span>
              </button>
            ))}
          </div>
        </>
      )}

      {activities.length > 0 && (
        <div className="mt-1 flex flex-wrap gap-1.5">
          {activities.map((a, i) => (
            <span
              key={`${a.name}-${i}`}
              className="rounded-full border border-line px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.08em] text-muted"
            >
              {a.name}
              {a.minutes ? ` · ${a.minutes}m` : ""}
            </span>
          ))}
        </div>
      )}

      {showActivity ? (
        <ActivityForm
          date={date}
          onDone={() => {
            setShowActivity(false);
            // The fix for "the activity disappears". It saved correctly every time; the
            // screen simply never re-read the server, so the new row was invisible until
            // a manual reload.
            router.refresh();
          }}
          onError={setErr}
        />
      ) : (
        <button
          type="button"
          onClick={() => setShowActivity(true)}
          className="mt-1 self-start font-mono text-[10.5px] uppercase tracking-[0.1em] text-muted active:text-sage"
        >
          + Log sport, a walk or PT
        </button>
      )}

      {err && (
        <p role="alert" className="text-[12px] leading-snug text-alert">
          {err}
        </p>
      )}
    </div>
  );
}

const KINDS = [
  { kind: "pt" as const, label: "PT" },
  { kind: "sport" as const, label: "Sport" },
  { kind: "cardio" as const, label: "Cardio" },
  { kind: "walk" as const, label: "Walk" },
] as const;

/**
 * Logging something physical that was not a gym session.
 *
 * PT is first in the list deliberately. It is the input the stored rule "never schedule leg
 * press the day after PT" has always needed and never had, because `user_activities` holds
 * a recurring schedule and nobody ever filled it in.
 */
function ActivityForm({
  date,
  onDone,
  onError,
}: {
  date: string;
  onDone: () => void;
  onError: (e: string | null) => void;
}) {
  const [kind, setKind] = useState<(typeof KINDS)[number]["kind"]>("pt");
  const [name, setName] = useState("");
  const [minutes, setMinutes] = useState("");
  const [pending, start] = useTransition();

  function save() {
    onError(null);
    const mins = minutes.trim() ? Number(minutes.trim()) : null;
    if (mins !== null && !Number.isFinite(mins)) {
      onError("Minutes should be a number.");
      return;
    }
    start(async () => {
      const res = await logActivity({
        date,
        kind,
        // Defaults to the kind's own label, so PT needs no typing at all — which is the
        // whole point of making it the easy case.
        name: name.trim() || KINDS.find((k) => k.kind === kind)!.label,
        minutes: mins,
      });
      if (!res.ok) {
        onError(res.error ?? "That did not save.");
        return;
      }
      onDone();
    });
  }

  return (
    <div className="mt-1 flex flex-col gap-2 rounded-[12px] border border-line bg-surface-2 px-3 py-2.5">
      <div className="grid grid-cols-4 gap-1.5">
        {KINDS.map((k) => (
          <button
            key={k.kind}
            type="button"
            onClick={() => setKind(k.kind)}
            aria-pressed={kind === k.kind}
            className={`rounded-[9px] border py-2 font-mono text-[11px] uppercase tracking-[0.08em] ${
              kind === k.kind
                ? "border-sage bg-sage text-ink"
                : "border-line bg-card-2 text-muted"
            }`}
          >
            {k.label}
          </button>
        ))}
      </div>
      <div className="flex gap-1.5">
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={KINDS.find((k) => k.kind === kind)!.label}
          aria-label="What was it"
          className="min-w-0 flex-1 rounded-[9px] border border-line bg-card px-2.5 py-2 text-[14px] text-bone outline-none placeholder:text-steel/60"
        />
        <input
          type="text"
          inputMode="numeric"
          value={minutes}
          onChange={(e) => setMinutes(e.target.value)}
          placeholder="min"
          aria-label="Minutes"
          className="w-[64px] rounded-[9px] border border-line bg-card px-2 py-2 text-center font-mono text-[14px] tabular-nums text-bone outline-none placeholder:text-steel/60"
        />
      </div>
      <div className="flex gap-1.5">
        <button
          type="button"
          onClick={save}
          disabled={pending}
          className="flex-1 rounded-full bg-sage py-2 font-sans text-[12px] font-bold uppercase tracking-[0.08em] text-ink disabled:opacity-60"
        >
          {pending ? "Saving" : "Log it"}
        </button>
        <button
          type="button"
          onClick={onDone}
          className="rounded-full border border-line px-4 py-2 font-mono text-[11px] uppercase tracking-[0.1em] text-muted"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
