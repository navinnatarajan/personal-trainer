"use client";

import {
  SPLIT_LABEL,
  capacityAdvice,
  recommendSplit,
  spacingAdvice,
  splitAdvice,
  type Split,
} from "@/lib/coach/splits";

/**
 * The split guidance, shown beside the picker.
 *
 * Advice, never a gate. The onboarding form used to *refuse* push/pull/legs under three
 * days; it now says what the choice costs and lets it through, because a guideline that
 * blocks is a rule and these were asked for as guidelines.
 *
 * Three things can be said, in order of how much they matter:
 *   1. The recommendation for this number of sessions — always.
 *   2. What the chosen split costs, if it is not the recommended one.
 *   3. Whether the week can hold enough work at all, and how to fix it.
 */
export function SplitAdvice({
  split,
  sessionsPerWeek,
  dayBudgets,
  dows,
}: {
  split: Split;
  /** Null when never asked; the caller passes the available-day count as a fallback. */
  sessionsPerWeek: number;
  /** Session lengths of the chosen days, longest first. */
  dayBudgets: number[];
  /** ISO weekdays chosen, for the spacing check. */
  dows: number[];
}) {
  const rec = recommendSplit(sessionsPerWeek);
  const chosen = splitAdvice(split, sessionsPerWeek);
  const chosenBudgets = [...dayBudgets].sort((a, b) => b - a).slice(0, sessionsPerWeek);
  const capacity = capacityAdvice(chosenBudgets, dayBudgets.slice(sessionsPerWeek));
  const spacing = spacingAdvice(dows, split === "coach_decides" ? rec.split : split);

  const notes = [chosen, capacity, spacing].filter((a) => a !== null);

  return (
    <div className="mt-2 flex flex-col gap-2">
      <p className="text-[12.5px] leading-snug text-muted">
        At {sessionsPerWeek} session{sessionsPerWeek === 1 ? "" : "s"} a week the usual
        choice is{" "}
        <span className="font-semibold text-bone">{SPLIT_LABEL[rec.split]}</span> —{" "}
        {rec.frequency}. {rec.note}
      </p>

      {notes.map((a) => (
        <div
          key={a!.headline}
          className={`rounded-[10px] border px-3 py-2.5 ${
            a!.severity === "caution"
              ? "border-clay/50 bg-clay/10"
              : "border-line bg-card-2"
          }`}
        >
          <p className="text-[12.5px] font-semibold leading-snug text-bone">{a!.headline}</p>
          <p className="mt-1 text-[12px] leading-snug text-muted">{a!.detail}</p>
        </div>
      ))}

      {notes.length > 0 && (
        <p className="text-[11.5px] leading-snug text-steel">
          These are guidelines, not limits — pick what you want and the plan will say where
          it costs you something.
        </p>
      )}
    </div>
  );
}
