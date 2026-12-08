"use client";

import { useState } from "react";

import { Spark } from "@/components/spark";
import type { StarredLift } from "@/lib/coach/muscle-balance";

/**
 * A muscle group's history, opened from its row, with a choice of which lift to look at.
 *
 * The row above it reports one lift — the representative one — and that was the whole
 * picture a group had. But Chest's representative is Incline Bench and some weeks Flat
 * Bench is the more interesting number, and Shoulders has a real question between Lateral
 * Raise and DB Shoulder Press. The derivation always knew about every lift in the group;
 * the screen only ever showed one of them.
 *
 * This is the one interactive leaf on an otherwise server-rendered screen. Review stopped
 * being a client component when the old tab state went away, and this trades a little of
 * that back deliberately: a chart you can switch between lifts needs state somewhere, and
 * a 60-line leaf is cheaper to understand than a CSS-only radio-and-`:has()` contraption
 * doing the same job invisibly.
 */
export function GroupDetail({ lifts }: { lifts: StarredLift[] }) {
  // The representative lift leads the array, so index 0 is the right default.
  const [i, setI] = useState(0);
  const lift = lifts[i];

  if (!lift) {
    return (
      <p className="mt-2 text-[12px] leading-snug text-muted">
        Nothing logged in this group yet, so there is no line to draw.
      </p>
    );
  }

  const start = lift.startWeight;
  const now = lift.latestWeight;
  const peak = lift.peakWeight;

  return (
    <div className="mt-2 flex flex-col gap-2 border-t border-line-2 pt-2">
      {/* Only when there is a choice to make. One lift and a row of one chip is furniture. */}
      {lifts.length > 1 && (
        <div className="-mx-0.5 flex flex-wrap gap-1">
          {lifts.map((l, n) => (
            <button
              key={l.name}
              type="button"
              onClick={() => setI(n)}
              aria-pressed={n === i}
              className={`min-h-[32px] rounded-full border px-2.5 font-mono text-[10px] uppercase tracking-[0.06em] ${
                n === i ? "border-sage bg-sage/15 text-sage" : "border-line text-muted"
              }`}
            >
              {l.name.replace(/\s*\(.*\)$/, "")}
            </button>
          ))}
        </div>
      )}

      <Spark series={lift.series} peak={peak} height={46} />

      <p className="font-mono text-[10.5px] leading-snug text-muted">
        {start !== null && lift.startDate ? (
          <>
            {start} lb on {lift.startDate.slice(5)} → {now} lb now
            {peak !== null && now !== null && peak > now
              ? `, best ${peak}`
              : peak !== null
                ? ", your best yet"
                : ""}
            {lift.sessions ? ` · ${lift.sessions} session${lift.sessions === 1 ? "" : "s"}` : ""}
          </>
        ) : (
          "No history for this lift yet."
        )}
      </p>

      {/* What progression says next, which is the only forward-looking number here. */}
      {lift.workingWeight !== null && (
        <p className="font-mono text-[10.5px] leading-snug text-steel">
          Next prescribed: {lift.workingWeight} lb
          {lift.lastMoved ? ` · last moved ${lift.lastMoved.slice(5)}` : " · never moved"}
        </p>
      )}
    </div>
  );
}
