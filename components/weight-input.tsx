"use client";

import { useState, useTransition } from "react";

import { logWeight } from "@/app/actions";
import { weightDelta } from "@/lib/body/weight";

/**
 * Today's weight, on the screen the app opens on.
 *
 * One number, asked for once a day, and the highest value per tap in the app: fifteen
 * weeks of readings answered the question a food diary was supposed to answer, and did it
 * from five numbers rather than a hundred.
 *
 * Deliberately not a prompt. It sits in place showing the last reading, and typing over it
 * is the whole interaction — no modal, no "log your weight?" nag. The nutrition ask failed
 * by being a repeated request, and that failure is a stored coaching rule.
 */
export function WeightInput({
  todayLbs,
  previousLbs,
  previousDate,
}: {
  /** Already logged today, if it has been. */
  todayLbs: number | null;
  /** The most recent reading before today, for the comparison line. */
  previousLbs: number | null;
  previousDate: string | null;
}) {
  const [value, setValue] = useState(todayLbs === null ? "" : String(todayLbs));
  const [saved, setSaved] = useState<number | null>(todayLbs);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const delta = saved === null ? null : weightDelta(saved, previousLbs);

  function save() {
    setError(null);
    startTransition(async () => {
      const res = await logWeight(value);
      if (!res.ok || res.lbs === undefined) {
        setError(res.error ?? "That did not save.");
        return;
      }
      setSaved(res.lbs);
      setValue(String(res.lbs));
    });
  }

  return (
    <div className="flex flex-col gap-2 rounded-[16px] border border-line bg-card px-4 py-3.5">
      <div className="flex items-center gap-3">
        <span className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-steel">
          Weight
        </span>
        <input
          type="text"
          inputMode="decimal"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onBlur={() => {
            // Saves on blur as well as on tap, because the commonest way to lose a typed
            // number is to type it and then put the phone down.
            if (value.trim() && String(saved ?? "") !== value.trim()) save();
          }}
          placeholder={previousLbs === null ? "lb" : String(previousLbs)}
          aria-label="Today's weight in pounds"
          disabled={pending}
          className="w-[86px] rounded-[10px] border border-line bg-card-2 px-2.5 py-2 text-center font-mono text-[16px] font-semibold tabular-nums text-bone outline-none placeholder:font-normal placeholder:text-steel/60 disabled:opacity-50"
        />
        <button
          type="button"
          onClick={save}
          disabled={pending || !value.trim()}
          className="rounded-full border border-line px-3.5 py-2 font-mono text-[11px] uppercase tracking-[0.1em] text-muted active:border-sage active:text-sage disabled:opacity-40"
        >
          {pending ? "Saving" : saved === null ? "Log" : "Update"}
        </button>
        <span className="ml-auto shrink-0 text-right font-mono text-[11px] tabular-nums text-steel">
          {delta === null
            ? previousDate
              ? `last ${previousDate.slice(5)}`
              : "first reading"
            : delta.direction === "flat"
              ? "no change"
              : `${delta.direction === "up" ? "+" : "−"}${delta.lbs} lb`}
        </span>
      </div>

      {error && (
        <p role="alert" className="text-[12px] leading-snug text-alert">
          {error}
        </p>
      )}
    </div>
  );
}
