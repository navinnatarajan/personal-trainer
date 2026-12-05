"use client";

import { useState } from "react";

import { chartBounds, plotPoints, type Consistency } from "@/lib/lift/review";
import type { MuscleGroupSummary } from "@/lib/coach/muscle-balance";

/**
 * Review — three inputs you control, and the outcomes they produce.
 *
 * The framing came from review and is better than the three questions it replaced: it
 * separates what can be acted on from what can only be watched, and it puts protein and
 * calories where they belong. They are behaviour outside the gym, an input, not a result.
 */

const COLUMNS = [
  { title: "Back + Arms", groups: ["Back", "Biceps", "Triceps"] },
  { title: "Chest + Shoulders", groups: ["Chest", "Shoulders"] },
  { title: "Legs + Core", groups: ["Legs", "Core"] },
];

function statusColour(days: number | null, never: boolean): string {
  if (never) return "bg-alert";
  if (days === null) return "bg-line";
  if (days <= 3) return "bg-moss";
  if (days <= 7) return "bg-sage";
  if (days <= 14) return "bg-clay";
  return "bg-alert";
}

export function ReviewScreen({
  notes,
  groups,
  neglected,
  principleFindings,
  consistency,
  medianSessionMin,
  overBudget,
  recentDurations,
  weights,
  bodyFat,
  nutrition,
}: {
  notes: Array<{ q: string; verdict: string; detail: string }>;
  groups: MuscleGroupSummary[];
  neglected: string[];
  principleFindings: Array<{ principle: string; severity: string; message: string }>;
  consistency: Consistency;
  medianSessionMin: number | null;
  overBudget: number;
  recentDurations: number;
  weights: Array<{ date: string; lbs: number }>;
  bodyFat: Array<{ date: string; pct: number }>;
  nutrition: { proteinTarget: number | null; calorieTarget: number | null };
}) {
  const byGroup = new Map(groups.map((g) => [g.group, g]));

  // The column in the worst state opens first, so the panel always has content and what
  // needs attention is what you see.
  const severity = (c: (typeof COLUMNS)[number]) => {
    const mine = c.groups.map((g) => byGroup.get(g)).filter((g) => g !== undefined);
    if (mine.some((g) => g!.neverTrained)) return 1000;
    return Math.max(...mine.map((g) => g!.daysSinceTrained ?? 0));
  };
  const [tab, setTab] = useState(() =>
    COLUMNS.reduce((best, c, i) => (severity(c) > severity(COLUMNS[best]) ? i : best), 0),
  );

  const maxWeek = Math.max(1, ...consistency.weeks.map((w) => w.logged + w.attendance));
  const wBounds = chartBounds(weights.map((w) => w.lbs), 6);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <span className="font-mono text-[11px] font-bold uppercase tracking-[0.16em] text-steel">
          Review
        </span>
        <h1 className="mt-1.5 font-display text-[28px] font-semibold uppercase leading-[1.05] tracking-[-0.03em] text-bone">
          Where you actually are
        </h1>
        <p className="mt-1.5 text-[12.5px] text-muted">
          {consistency.weeksElapsed} weeks in. Nothing here is a projection.
        </p>
      </div>

      {/* One verdict per question, generated from the derivations so it cannot drift. */}
      <div className="flex flex-col gap-1.5">
        {notes.map((n) => (
          <div
            key={n.q}
            className="flex flex-col gap-0.5 rounded-[12px] border border-line border-l-2 border-l-sage bg-card px-3 py-2.5"
          >
            <span className="font-mono text-[9.5px] uppercase tracking-[0.1em] text-steel">
              {n.q}
            </span>
            <span className="text-[14.5px] font-semibold leading-snug text-bone">
              {n.verdict}
            </span>
            <span className="text-[12.5px] leading-relaxed text-muted">{n.detail}</span>
          </div>
        ))}
      </div>

      <Band>Inputs — what you control</Band>

      <Section n="01" title="Am I getting stronger — everywhere?">
        <div className="grid grid-cols-3 gap-1.5">
          {COLUMNS.map((c, i) => {
            const mine = c.groups.map((g) => byGroup.get(g)).filter((g) => g !== undefined);
            const sets = mine.reduce((a, g) => a + g!.setsInWindow, 0);
            const anyNever = mine.some((g) => g!.neverTrained);
            const trained = mine
              .map((g) => g!.daysSinceTrained)
              .filter((d): d is number => d !== null);
            // The STALEST member, not the freshest: a column exists to catch a third of
            // the body being under-served, so its summary has to be its worst part.
            const days = trained.length ? Math.max(...trained) : null;
            const colour = statusColour(days, anyNever);
            const headline = mine.find((g) => g!.starred)?.starred ?? null;
            return (
              <button
                key={c.title}
                type="button"
                onClick={() => setTab(i)}
                aria-pressed={tab === i}
                className={`flex flex-col items-center gap-1 rounded-[14px] border px-2 py-2.5 text-center ${
                  tab === i ? "border-sage bg-surface-2" : "border-line bg-card"
                }`}
              >
                <span className={`h-1 w-full rounded-sm ${colour}`} />
                <span className="mt-1 text-[12px] font-semibold leading-tight text-bone">
                  {c.title}
                </span>
                <span className="font-mono text-[18px] leading-none tabular-nums text-bone">
                  {headline?.workingWeight ?? "—"}
                  <span className="font-mono text-[9px] text-steel"> lb</span>
                </span>
                <span className="font-mono text-[9px] leading-tight text-steel">
                  {anyNever
                    ? `${sets} sets · ${mine
                        .filter((g) => g!.neverTrained)
                        .map((g) => g!.group)
                        .join(", ")} never`
                    : `${sets} sets · stalest ${days}d`}
                </span>
              </button>
            );
          })}
        </div>

        <div className="mt-1.5 flex flex-col gap-1.5 rounded-[14px] border border-sage bg-card p-2.5">
          {COLUMNS[tab].groups
            .map((g) => byGroup.get(g))
            .filter((g) => g !== undefined)
            .map((g) => (
              <div
                key={g!.group}
                className="grid grid-cols-[8px_1fr_auto] items-center gap-2.5 rounded-[10px] bg-surface-2 px-2.5 py-2"
              >
                <span
                  className={`h-2 w-2 rounded-full ${statusColour(
                    g!.daysSinceTrained,
                    g!.neverTrained,
                  )}`}
                />
                <span>
                  <span className="block text-[13px] font-semibold leading-tight text-bone">
                    {g!.group}
                  </span>
                  <span className="block font-mono text-[10.5px] text-steel">
                    {g!.neverTrained ? "never trained" : `${g!.daysSinceTrained}d ago`} ·{" "}
                    {g!.setsInWindow} sets / 4wk
                    {g!.stalled.length ? " · stalled" : ""}
                  </span>
                </span>
                <span className="text-right font-mono text-[13px] tabular-nums text-bone">
                  {g!.starred ? (g!.starred.workingWeight ?? "find it") : "—"}
                  <span className="block font-mono text-[10px] text-steel">
                    {g!.starred
                      ? `${g!.starred.name.replace(/ \(.*\)$/, "")} · ${
                          g!.starred.lastMoved
                            ? `moved ${g!.starred.lastMoved.slice(5)}`
                            : "never moved"
                        }`
                      : "no lift logged"}
                  </span>
                </span>
              </div>
            ))}
        </div>

        {neglected.map((l) => (
          <p
            key={l}
            className="mt-2 border-l-2 border-alert pl-2.5 text-[12.5px] leading-snug text-bone"
          >
            {l}
          </p>
        ))}

        {/*
          The same principles the plan is designed against, now checked against what was
          actually performed. That symmetry is the point: a principle that only shapes
          plans is a slogan, and one that only judges the past cannot be acted on.
        */}
        {principleFindings.length > 0 && (
          <div className="mt-3 rounded-[16px] border border-line bg-card p-3.5">
            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-steel">
              Against your principles
            </p>
            {principleFindings.map((f) => (
              <p
                key={f.principle + f.message}
                className={`mt-2 border-l-2 pl-2.5 text-[12.5px] leading-snug text-bone ${
                  f.severity === "caution" ? "border-alert" : "border-steel"
                }`}
              >
                {f.message}
              </p>
            ))}
          </div>
        )}
      </Section>

      <Section n="02" title="Am I being consistent?">
        <div className="rounded-[16px] border border-line bg-card p-3.5">
          <div className="grid grid-cols-3 gap-1.5">
            <Kpi
              value={String(consistency.thisWeek)}
              label="this week"
              sub={`${consistency.vsLifetime >= 0 ? "+" : ""}${consistency.vsLifetime.toFixed(
                1,
              )} vs usual`}
              subColour={consistency.vsLifetime >= 0 ? "text-moss" : "text-clay"}
            />
            <Kpi
              value={consistency.lifetimeRate.toFixed(2)}
              label="per week"
              sub={`${consistency.totalSessions} over ${consistency.weeksElapsed} weeks`}
            />
            <Kpi
              value={medianSessionMin === null ? "—" : String(medianSessionMin)}
              label="min typical"
              sub={
                overBudget
                  ? `${overBudget} of last ${recentDurations} over 35`
                  : "inside budget"
              }
            />
          </div>

          <div className="mt-3 flex items-end gap-1" style={{ height: 56 }}>
            {consistency.weeks.map((w) => {
              const v = w.logged + w.attendance;
              return (
                <span
                  key={w.monday}
                  title={`${w.monday}: ${v} session${v === 1 ? "" : "s"}`}
                  className="flex-1"
                  style={{ height: "100%", display: "flex", alignItems: "flex-end" }}
                >
                  <span
                    className={`w-full rounded-sm ${v === 0 ? "bg-alert" : "bg-mist"}`}
                    style={{ height: `${Math.max(3, (v / maxWeek) * 100)}%` }}
                  />
                </span>
              );
            })}
          </div>
          <p className="mt-2 text-[12.5px] leading-snug text-muted">
            Sessions a week since {consistency.weeks[0]?.monday ?? "—"}. Red is a week with
            nothing.
          </p>

          <div className="mt-3 flex flex-col">
            {consistency.weeks
              .slice()
              .reverse()
              .map((w) => {
                const v = w.logged + w.attendance;
                return (
                  <div
                    key={w.monday}
                    className="grid grid-cols-[42px_1fr_46px] items-center gap-2 border-t border-line-2 py-1.5"
                  >
                    <span className="font-mono text-[11px] text-steel">
                      {w.monday.slice(5)}
                    </span>
                    <span className="flex gap-1">
                      {[1, 2, 3, 4, 5, 6, 7].map((d) => (
                        <span
                          key={d}
                          className={`h-4 flex-1 rounded-sm ${
                            w.dows.includes(d) ? "bg-mist" : "bg-surface-2"
                          }`}
                        />
                      ))}
                    </span>
                    <span className="text-right font-mono text-[11px] tabular-nums text-bone">
                      {w.planned === null ? v : `${v}/${w.planned}`}
                    </span>
                  </div>
                );
              })}
          </div>
        </div>
      </Section>

      <Section n="03" title="Am I eating for it?">
        <div className="rounded-[16px] border border-line bg-card p-3.5">
          <div className="flex items-baseline justify-between gap-3">
            <span>
              <span className="font-mono text-[24px] tabular-nums text-bone">—</span>
              <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-steel">
                {" "}
                / {nutrition.proteinTarget ?? "—"} g protein
              </span>
            </span>
            <span>
              <span className="font-mono text-[24px] tabular-nums text-bone">—</span>
              <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-steel">
                {" "}
                / {nutrition.calorieTarget ?? "—"} kcal
              </span>
            </span>
          </div>
          <p className="mt-2 text-[12.5px] leading-snug text-muted">
            Nothing logged yet. Protein and calories are one tap each on the Lift screen —
            gram and calorie ranges, not percentages — and land here as two lines against
            their targets.
          </p>
        </div>
      </Section>

      <Band>Outcomes — what those produce</Band>

      <Section n="04" title="Weight and composition">
        <div className="rounded-[16px] border border-line bg-card p-3.5">
          <div className="flex items-baseline justify-between gap-3">
            <span>
              <span className="font-mono text-[24px] tabular-nums text-bone">
                {weights.length ? weights[weights.length - 1].lbs.toFixed(1) : "—"}
              </span>
              <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-steel">
                {" "}
                lb
              </span>
            </span>
            <span
              className={`font-mono text-[10px] uppercase tracking-[0.1em] ${
                weights.length > 1 &&
                Math.abs(weights[weights.length - 1].lbs - weights[0].lbs) < 1
                  ? "text-clay"
                  : "text-bone"
              }`}
            >
              {weights.length > 1
                ? `${
                    weights[weights.length - 1].lbs - weights[0].lbs > 0 ? "+" : ""
                  }${(weights[weights.length - 1].lbs - weights[0].lbs).toFixed(1)} lb in ${
                    consistency.weeksElapsed
                  } weeks`
                : "no trend yet"}
            </span>
          </div>

          {wBounds && weights.length > 1 && (
            <svg viewBox="0 0 380 64" className="mt-2 block h-auto w-full" role="img" aria-label="Weight trend">
              <polyline
                points={plotPoints(weights.map((w) => w.lbs), wBounds, 380, 64)}
                fill="none"
                stroke="var(--color-sage)"
                strokeWidth="2"
                strokeLinejoin="round"
              />
            </svg>
          )}
          <p className="mt-1.5 text-[12.5px] leading-snug text-muted">
            {weights.length} readings.{" "}
            {weights.length > 1 &&
            Math.abs(weights[weights.length - 1].lbs - weights[0].lbs) < 1
              ? "Flat against a fat-loss goal means intake is at maintenance — which is the point of putting this under outcomes: the three inputs above are the only things that move it."
              : "The three inputs above are the only things that move this."}
          </p>
        </div>

        <div className="mt-1.5 rounded-[16px] border border-line bg-card p-3.5">
          <div className="flex items-baseline justify-between gap-3">
            <span>
              <span className="font-mono text-[24px] tabular-nums text-bone">
                {bodyFat.length ? bodyFat[bodyFat.length - 1].pct.toFixed(1) : "—"}
              </span>
              <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-steel">
                {" "}
                % body fat
              </span>
            </span>
            <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-steel">
              {bodyFat.length === 0
                ? "never measured"
                : bodyFat.length === 1
                  ? `one reading, ${bodyFat[0].date}`
                  : `${bodyFat.length} readings`}
            </span>
          </div>
          <p className="mt-1.5 text-[12.5px] leading-snug text-muted">
            {bodyFat.length < 2
              ? "One reading cannot carry a trend, so there is no line here. This is the more useful outcome than weight for a recomposition — weight can sit still while this moves — and it needs a repeatable method before the number means anything."
              : "Trend shown once there are enough readings taken the same way."}
          </p>
        </div>
      </Section>
    </div>
  );
}

function Band({ children }: { children: React.ReactNode }) {
  return (
    <p className="mt-4 border-b border-line pb-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-sage">
      {children}
    </p>
  );
}

function Section({
  n,
  title,
  children,
}: {
  n: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="mt-1">
      <span className="block font-mono text-[9.5px] tracking-[0.14em] text-line">{n}</span>
      <h2 className="mb-2 font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-steel">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Kpi({
  value,
  label,
  sub,
  subColour = "text-steel",
}: {
  value: string;
  label: string;
  sub: string;
  subColour?: string;
}) {
  return (
    <span className="flex flex-col gap-0.5 rounded-[11px] bg-surface-2 px-2.5 py-2">
      <b className="font-mono text-[19px] font-semibold leading-none tabular-nums text-bone">
        {value}
      </b>
      <span className="font-mono text-[9.5px] uppercase tracking-[0.1em] text-steel">
        {label}
      </span>
      <span className={`font-mono text-[9.5px] leading-tight ${subColour}`}>{sub}</span>
    </span>
  );
}
