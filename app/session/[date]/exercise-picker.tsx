"use client";

import { useMemo, useState } from "react";

import type { ExerciseOption } from "./actions";

/**
 * The mid-session exercise chooser, used for both adding and swapping.
 *
 * Every row carries the weight and reps progression would prescribe plus the reason it
 * gives, because the point of choosing from here rather than typing freehand is that the
 * app already knows what he lifts. A picker that offered only names would move the
 * remembering back onto him, which is the friction the whole product exists to remove.
 *
 * Built for one hand at a rack: full-screen rather than a dialog, rows tall enough to hit
 * without aiming, and search first because the library is long enough to scroll past.
 */
export function ExercisePicker({
  title,
  subtitle,
  options,
  excludeIds,
  loading,
  onPick,
  onCancel,
}: {
  title: string;
  subtitle: string | null;
  options: ExerciseOption[];
  /** Already in this session: shown as unavailable rather than hidden, so it is obvious why. */
  excludeIds: ReadonlySet<string>;
  loading: boolean;
  onPick: (option: ExerciseOption) => void;
  onCancel: () => void;
}) {
  const [query, setQuery] = useState("");

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matched = q
      ? options.filter(
          (o) =>
            o.name.toLowerCase().includes(q) || o.muscleGroup.toLowerCase().includes(q),
        )
      : options;

    const by = new Map<string, ExerciseOption[]>();
    for (const o of matched) {
      const list = by.get(o.muscleGroup);
      if (list) list.push(o);
      else by.set(o.muscleGroup, [o]);
    }
    // Exercises he has actually trained come first within a group: the thing he is
    // reaching for mid-session is far more often a lift with history than a new one.
    for (const list of by.values()) {
      list.sort((a, b) =>
        a.hasHistory === b.hasHistory ? a.name.localeCompare(b.name) : a.hasHistory ? -1 : 1,
      );
    }
    return [...by.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [options, query]);

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-surface">
      <header className="shrink-0 border-b border-line px-5 pb-3 pt-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-display text-[20px] font-semibold uppercase leading-[1.1] tracking-[-0.02em] text-bone">
              {title}
            </h2>
            {subtitle && (
              <p className="mt-1 truncate text-[13px] text-muted">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="-mr-1 shrink-0 rounded-[10px] border border-line px-3 py-2 font-mono text-[12px] uppercase tracking-[0.1em] text-muted"
          >
            Cancel
          </button>
        </div>

        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search exercises"
          aria-label="Search exercises"
          autoFocus
          className="mt-3 w-full rounded-[10px] border border-line bg-card-2 px-3 py-2.5 text-[15px] text-bone outline-none placeholder:text-steel/70"
        />
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-10 pt-4">
        {loading ? (
          <p className="py-8 text-center text-[14px] text-muted">Reading your history…</p>
        ) : groups.length === 0 ? (
          <p className="py-8 text-center text-[14px] text-muted">
            Nothing matches “{query}”.
          </p>
        ) : (
          groups.map(([group, list]) => (
            <section key={group} className="mb-6">
              <h3 className="mb-2 font-mono text-[11px] font-bold uppercase tracking-[0.16em] text-steel">
                {group}
              </h3>
              <ul className="flex flex-col gap-1.5">
                {list.map((o) => {
                  const already = excludeIds.has(o.exerciseId);
                  return (
                    <li key={o.exerciseId}>
                      <button
                        type="button"
                        disabled={already}
                        onClick={() => onPick(o)}
                        className={`w-full rounded-[12px] border px-3.5 py-3 text-left ${
                          already
                            ? "border-line-2 bg-card/40 opacity-50"
                            : "border-line bg-card active:border-sage"
                        }`}
                      >
                        <div className="flex items-baseline justify-between gap-3">
                          <span className="min-w-0 text-[15px] font-semibold leading-snug text-bone">
                            {o.name}
                          </span>
                          <span className="shrink-0 font-mono text-[13px] tabular-nums text-mist">
                            {already
                              ? "in session"
                              : o.suggestedWeight === null
                                ? o.unit === "BW"
                                  ? `× ${o.suggestedReps}`
                                  : "find it"
                                : `${o.suggestedWeight} × ${o.suggestedReps}`}
                          </span>
                        </div>
                        {o.note && (
                          <p className="mt-1 text-[12px] leading-snug text-muted">{o.note}</p>
                        )}
                        {!o.hasHistory && !already && (
                          <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.1em] text-clay">
                            no logged history
                          </p>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))
        )}
      </div>
    </div>
  );
}
