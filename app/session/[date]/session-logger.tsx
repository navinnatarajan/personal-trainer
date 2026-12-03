"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import {
  finishSession,
  logSet,
  pauseSession,
  resumeSession,
  startSession,
  unlogSet,
  addSessionExercise,
  exerciseOptions,
  removeSessionExercise,
  swapSessionExercise,
  type ExerciseOption,
} from "./actions";
import { ExercisePicker } from "./exercise-picker";
import { draftFor, prefillReps, prefillWeight } from "./prefill";

/**
 * The logging screen.
 *
 * Ported from the HTML tracker that preceded this app, which was already well-tuned for
 * use mid-workout: pre-filled weights, big tap targets, per-exercise rest timers. The
 * substantive change is timing — the old version inferred duration from set ticks, so a
 * "22 minute session" meant time between the first and last tick. Here start and finish
 * are explicit actions and every timestamp comes from the database.
 *
 * Online only for now. A dropped write surfaces as an error rather than being queued; the
 * localStorage write-through waits until a real session has been logged in a real gym,
 * because building it blind risks solving a problem that may not exist.
 */

export interface LoggerExercise {
  /** Null for an exercise added during the session: there is no prescription row. */
  plannedId: string | null;
  exerciseId: string;
  name: string;
  unit: string;
  sets: number;
  targetWeight: number | null;
  targetReps: string;
  restSec: number;
  supersetGroup: string | null;
  tag: string | null;
  coachingNote: string;
  sortOrder: number;
  /** Drives the "added" badge, and whether removing it needs a confirmation. */
  addedInSession: boolean;
}

interface LiveSession {
  id: string;
  status: string;
  startedAt: string | null;
  pausedMs: number;
  pausedAt: string | null;
  activeMs: number | null;
}

interface LoggedSet {
  exerciseId: string;
  setNumber: number;
  weightLbs: number | null;
  reps: number | null;
}

/** Local edits to a set before it is committed, keyed by exercise and set number. */
type Draft = Record<string, { weight: string; reps: string }>;

const key = (exerciseId: string, setNumber: number) => `${exerciseId}:${setNumber}`;


export function SessionLogger({
  date,
  dow,
  sessionName,
  budgetMin,
  warmupMin,
  warmupNote,
  headline,
  plannedSessionId,
  exercises,
  initialSession,
  initialSets,
}: {
  date: string;
  dow: string;
  sessionName: string;
  budgetMin: number | null;
  warmupMin: number | null;
  warmupNote: string | null;
  headline: string | null;
  plannedSessionId: string;
  exercises: LoggerExercise[];
  initialSession: LiveSession | null;
  initialSets: LoggedSet[];
}) {
  const router = useRouter();
  const [session, setSession] = useState(initialSession);
  const [sets, setSets] = useState<LoggedSet[]>(initialSets);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  /*
   * A clock that advances once a second.
   *
   * The elapsed time is derived from it rather than stored, because it is derived data:
   * the start and the banked pauses come from the database, and this only decides how
   * often to recompute. Storing it would mean an effect writing state on every tick,
   * which is a cascade rather than a synchronisation.
   */
  const now = useNow(session?.status === "active");

  /*
   * Drafts are seeded from the PRESCRIPTION, not only from what has already been logged.
   *
   * These numbers used to be rendered as the input's `placeholder` while its `value` was
   * "", so every prescribed set looked pre-filled and was not. Ticking it then failed
   * with "Enter a weight before ticking the set", and the only way through was retyping
   * the number already on screen — once per set, standing at the rack. A placeholder
   * styled to look like data is a lie about what will be submitted.
   *
   * Logged sets overwrite the prescription, because what was done beats what was asked.
   */
  const [drafts, setDrafts] = useState<Draft>(() => {
    const d: Draft = {};
    for (const ex of exercises) {
      for (let n = 1; n <= ex.sets; n++) {
        d[key(ex.exerciseId, n)] = {
          weight: prefillWeight(ex.unit, ex.targetWeight),
          reps: prefillReps(ex.targetReps),
        };
      }
    }
    for (const s of initialSets) {
      d[key(s.exerciseId, s.setNumber)] = {
        weight: s.weightLbs === null ? "" : String(s.weightLbs),
        reps: s.reps === null ? "" : String(s.reps),
      };
    }
    return d;
  });

  const paused = session?.status === "paused";
  const done = session?.status === "completed";
  // Changing the session's shape requires a session that is still open. A finished
  // session is a record of what happened, and the RPCs refuse to edit one.
  const running = session !== null && (session.status === "active" || paused);

  const elapsedMs = (() => {
    if (!session?.startedAt) return 0;
    if (session.activeMs !== null) return session.activeMs;
    const openPause = session.pausedAt ? now - new Date(session.pausedAt).getTime() : 0;
    return Math.max(
      0,
      now - new Date(session.startedAt).getTime() - session.pausedMs - openPause,
    );
  })();

  const overBudget = budgetMin !== null && elapsedMs > budgetMin * 60_000;

  const loggedCount = sets.length;
  const totalSets = exercises.reduce((a, e) => a + e.sets, 0);

  function begin() {
    setError(null);
    startTransition(async () => {
      const res = await startSession(plannedSessionId);
      if (!res.ok || !res.sessionId) {
        setError(res.error ?? "Could not start the session.");
        return;
      }
      // Reload so the clock comes from the database rather than being guessed here.
      router.refresh();
      setSession({
        id: res.sessionId,
        status: "active",
        startedAt: new Date().toISOString(),
        pausedMs: 0,
        pausedAt: null,
        activeMs: null,
      });
    });
  }

  function togglePause() {
    if (!session) return;
    setError(null);
    startTransition(async () => {
      const res = paused ? await resumeSession(session.id) : await pauseSession(session.id);
      if (!res.ok) {
        setError(res.error ?? "Could not change the session.");
        return;
      }
      setSession((s) =>
        s
          ? paused
            ? {
                ...s,
                status: "active",
                pausedMs:
                  s.pausedMs +
                  (s.pausedAt ? Date.now() - new Date(s.pausedAt).getTime() : 0),
                pausedAt: null,
              }
            : { ...s, status: "paused", pausedAt: new Date().toISOString() }
          : s,
      );
    });
  }

  function finish() {
    if (!session) return;
    setError(null);
    startTransition(async () => {
      const res = await finishSession(session.id);
      if (!res.ok) {
        setError(res.error ?? "Could not finish the session.");
        return;
      }
      router.refresh();
      setSession((s) => (s ? { ...s, status: "completed", activeMs: elapsedMs } : s));
    });
  }

  /*
   * The mid-session exercise picker.
   *
   * Options are fetched when it first opens rather than with the page: the list needs
   * progression state for every lift in the library, and most sessions never open it. One
   * fetch is cached for the rest of the session, since progression cannot change while a
   * session is running.
   */
  const [picker, setPicker] = useState<
    { mode: "add" } | { mode: "swap"; exercise: LoggerExercise } | null
  >(null);
  const [options, setOptions] = useState<ExerciseOption[] | null>(null);
  const [loadingOptions, setLoadingOptions] = useState(false);

  function openPicker(next: { mode: "add" } | { mode: "swap"; exercise: LoggerExercise }) {
    setError(null);
    setPicker(next);
    if (options === null && !loadingOptions) {
      setLoadingOptions(true);
      void exerciseOptions()
        .then(setOptions)
        .catch(() => setError("Could not read your exercise history. Try again."))
        .finally(() => setLoadingOptions(false));
    }
  }

  function pick(option: ExerciseOption) {
    if (!session || !picker) return;
    const current = picker;
    setPicker(null);
    startTransition(async () => {
      const res =
        current.mode === "add"
          ? await addSessionExercise({
              sessionId: session.id,
              option,
              // Three sets is the house default for an unplanned addition; he can tick
              // fewer, and a fourth row is not worth a prompt mid-session.
              sets: 3,
              sortOrder: null,
            })
          : await swapSessionExercise({
              sessionId: session.id,
              outExerciseId: current.exercise.exerciseId,
              option,
              sets: current.exercise.sets,
              restSec: current.exercise.restSec,
              sortOrder: current.exercise.sortOrder,
            });
      if (!res.ok) {
        setError(res.error ?? "That did not work. Try again.");
        return;
      }
      // Reload from the server rather than patching local state: the reconstruction of
      // (planned + added) - removed lives in one place, and duplicating it here is how
      // the two drift apart.
      router.refresh();
    });
  }

  function dropExercise(ex: LoggerExercise) {
    if (!session) return;
    setError(null);
    startTransition(async () => {
      const res = await removeSessionExercise({
        sessionId: session.id,
        exerciseId: ex.exerciseId,
      });
      if (!res.ok) {
        setError(res.error ?? "That did not work. Try again.");
        return;
      }
      router.refresh();
    });
  }

  const commitSet = useCallback(
    (ex: LoggerExercise, setNumber: number) => {
      if (!session) return;
      const d = draftFor(drafts, ex.exerciseId, setNumber, ex);
      const weight = ex.unit === "BW" ? 0 : Number(d?.weight);
      const reps = Number(d?.reps);

      if (ex.unit !== "BW" && (!d?.weight || Number.isNaN(weight))) {
        setError("Enter a weight before ticking the set.");
        return;
      }
      if (!d?.reps || Number.isNaN(reps)) {
        setError("Enter the reps before ticking the set.");
        return;
      }

      setError(null);
      startTransition(async () => {
        const res = await logSet({
          sessionId: session.id,
          exerciseId: ex.exerciseId,
          setNumber,
          weightLbs: weight,
          reps,
        });
        if (!res.ok) {
          setError(res.error ?? "Could not save that set.");
          return;
        }
        setSets((prev) => [
          ...prev.filter((s) => !(s.exerciseId === ex.exerciseId && s.setNumber === setNumber)),
          { exerciseId: ex.exerciseId, setNumber, weightLbs: weight, reps },
        ]);
      });
    },
    [session, drafts],
  );

  function undoSet(ex: LoggerExercise, setNumber: number) {
    if (!session) return;
    setError(null);
    startTransition(async () => {
      const res = await unlogSet({
        sessionId: session.id,
        exerciseId: ex.exerciseId,
        setNumber,
      });
      if (!res.ok) {
        setError(res.error ?? "Could not undo that set.");
        return;
      }
      setSets((prev) =>
        prev.filter((s) => !(s.exerciseId === ex.exerciseId && s.setNumber === setNumber)),
      );
    });
  }

  const isLogged = (exerciseId: string, setNumber: number) =>
    sets.some((s) => s.exerciseId === exerciseId && s.setNumber === setNumber);

  // Removing an exercise with work logged against it would hide sets that exist, so the
  // control is not offered. The RPC refuses it as well — this only keeps a dead button
  // off the screen.
  const hasAnyLoggedSet = (ex: LoggerExercise) =>
    sets.some((s) => s.exerciseId === ex.exerciseId);

  // ---------------------------------------------------------------------------

  if (done) {
    return (
      <Recap
        dow={dow}
        sessionName={sessionName}
        elapsedMs={session?.activeMs ?? elapsedMs}
        budgetMin={budgetMin}
        sets={sets}
        exercises={exercises}
      />
    );
  }

  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col px-4 pb-28 pt-5">
      <header className="flex items-baseline justify-between">
        <span className="font-mono text-[11px] font-bold uppercase tracking-[0.16em] text-steel">
          {dow} · {date}
        </span>
        <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-steel">
          {loggedCount}/{totalSets} sets
        </span>
      </header>

      <h1 className="mt-2.5 font-display text-[30px] font-semibold uppercase leading-none tracking-[-0.03em] text-bone">
        {sessionName}
      </h1>
      {headline && <p className="mt-2 text-[13px] leading-relaxed text-muted">{headline}</p>}

      {!session ? (
        <>
          {warmupNote && (
            <div className="mt-5 rounded-[14px] border border-line bg-card p-4">
              <span className="font-sans text-[10px] font-bold uppercase tracking-[0.12em] text-muted">
                Warmup · {warmupMin ?? 5} min
              </span>
              <p className="mt-1.5 text-[13px] leading-relaxed text-bone">{warmupNote}</p>
            </div>
          )}
          <button
            type="button"
            onClick={begin}
            disabled={pending}
            className="mt-5 w-full rounded-full bg-sage px-5 py-4 font-sans text-[15px] font-bold uppercase tracking-[0.1em] text-ink disabled:opacity-60"
          >
            {pending ? "Starting…" : "Start session"}
          </button>
          <p className="mt-2.5 text-center text-[12px] text-steel">
            The clock starts now, not at your first set — warmup counts.
          </p>
        </>
      ) : (
        <div className="mt-4 flex flex-col gap-4">
          {exercises.map((ex) => (
            <ExerciseBlock
              // Keyed by exercise, not plannedId: an exercise added mid-session has no
              // prescription row, so plannedId is null for all of them and React would
              // reuse one card's state for another.
              key={ex.exerciseId}
              exercise={ex}
              drafts={drafts}
              setDrafts={setDrafts}
              isLogged={isLogged}
              onCommit={commitSet}
              onUndo={undoSet}
              onSwap={running ? () => openPicker({ mode: "swap", exercise: ex }) : undefined}
              onDrop={
                running && ex.addedInSession && !hasAnyLoggedSet(ex)
                  ? () => dropExercise(ex)
                  : undefined
              }
              disabled={pending || paused}
            />
          ))}

          {running && (
            <button
              type="button"
              onClick={() => openPicker({ mode: "add" })}
              disabled={pending}
              className="rounded-[16px] border border-dashed border-line px-4 py-4 text-center font-mono text-[12px] uppercase tracking-[0.12em] text-muted active:border-sage active:text-sage disabled:opacity-50"
            >
              + Add an exercise
            </button>
          )}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="mt-4 rounded-[12px] border border-alert/40 bg-alert-soft px-4 py-3"
        >
          <p className="text-[13px] leading-relaxed text-alert">{error}</p>
        </div>
      )}

      {session && (
        <ClockBar
          elapsedMs={elapsedMs}
          budgetMin={budgetMin}
          overBudget={overBudget}
          paused={paused}
          pending={pending}
          onTogglePause={togglePause}
          onFinish={finish}
        />
      )}

      {picker && (
        <ExercisePicker
          title={picker.mode === "add" ? "Add an exercise" : "Swap this exercise"}
          subtitle={
            picker.mode === "swap"
              ? `Replacing ${picker.exercise.name}`
              : "Weights and reps come from your own history"
          }
          options={options ?? []}
          // On a swap the exercise being replaced is not excluded — picking it back is a
          // harmless no-op and the RPC rejects it with a readable message.
          excludeIds={
            new Set(
              exercises
                .filter((e) => picker.mode === "add" || e.exerciseId !== picker.exercise.exerciseId)
                .map((e) => e.exerciseId),
            )
          }
          loading={loadingOptions && options === null}
          onPick={pick}
          onCancel={() => setPicker(null)}
        />
      )}
    </main>
  );
}

// ---------------------------------------------------------------------------

/**
 * Current time, re-read once a second while `ticking`.
 *
 * Isolating the impurity here keeps render pure: the component derives everything from
 * this value rather than calling Date.now() while rendering.
 */
function useNow(ticking: boolean): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!ticking) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [ticking]);

  return now;
}

function ExerciseBlock({
  exercise,
  drafts,
  setDrafts,
  isLogged,
  onCommit,
  onUndo,
  onSwap,
  onDrop,
  disabled,
}: {
  exercise: LoggerExercise;
  drafts: Draft;
  setDrafts: React.Dispatch<React.SetStateAction<Draft>>;
  isLogged: (exerciseId: string, setNumber: number) => boolean;
  onCommit: (ex: LoggerExercise, setNumber: number) => void;
  onUndo: (ex: LoggerExercise, setNumber: number) => void;
  /** Undefined when the session is not open for changes, which hides the control. */
  onSwap?: () => void;
  /** Only offered for an addition with nothing logged against it yet. */
  onDrop?: () => void;
  disabled: boolean;
}) {
  /*
   * Rest is stored as a deadline, not a countdown.
   *
   * Counting down in state meant an effect calling setState to reach zero and again to
   * clear itself, which is a cascade. A deadline is a fact; the seconds remaining are
   * derived from it, and the timer survives the tab being backgrounded — a countdown
   * decremented by setTimeout silently drifts when the phone sleeps mid-rest.
   */
  const [restUntil, setRestUntil] = useState<number | null>(null);
  const restNow = useNow(restUntil !== null);
  const rest =
    restUntil === null ? null : Math.max(0, Math.ceil((restUntil - restNow) / 1000));
  const bodyweight = exercise.unit === "BW";

  function update(setNumber: number, field: "weight" | "reps", value: string) {
    setDrafts((d) => ({
      ...d,
      [key(exercise.exerciseId, setNumber)]: {
        weight: d[key(exercise.exerciseId, setNumber)]?.weight ?? "",
        reps: d[key(exercise.exerciseId, setNumber)]?.reps ?? "",
        [field]: value,
      },
    }));
  }

  return (
    <section className="overflow-hidden rounded-[16px] border border-line bg-card">
      <div className="flex flex-col gap-1.5 px-4 pb-3 pt-3.5">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-[15px] font-semibold leading-snug text-bone">
            {exercise.name}
            {exercise.tag && (
              <span className="ml-2 font-mono text-[10px] uppercase tracking-[0.1em] text-clay">
                {exercise.tag}
              </span>
            )}
          </h2>
          <span className="shrink-0 font-mono text-[12px] tabular-nums text-muted">
            {exercise.sets} × {exercise.targetReps}
          </span>
        </div>

        {(onSwap || onDrop || exercise.addedInSession) && (
          <div className="flex items-center gap-2">
            {exercise.addedInSession && (
              <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-sage">
                added
              </span>
            )}
            <span className="flex-1" />
            {onSwap && (
              <button
                type="button"
                onClick={onSwap}
                disabled={disabled}
                className="rounded-[8px] border border-line px-2.5 py-1.5 font-mono text-[11px] uppercase tracking-[0.1em] text-muted active:border-sage active:text-sage disabled:opacity-50"
              >
                Swap
              </button>
            )}
            {onDrop && (
              <button
                type="button"
                onClick={onDrop}
                disabled={disabled}
                className="rounded-[8px] border border-line px-2.5 py-1.5 font-mono text-[11px] uppercase tracking-[0.1em] text-muted active:border-alert active:text-alert disabled:opacity-50"
              >
                Remove
              </button>
            )}
          </div>
        )}
        {exercise.supersetGroup && (
          <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-mist">
            Superset {exercise.supersetGroup}
          </span>
        )}
        {exercise.coachingNote && (
          <p className="text-[12.5px] leading-relaxed text-muted">{exercise.coachingNote}</p>
        )}
      </div>

      <div className="flex flex-col border-t border-line-2">
        {Array.from({ length: exercise.sets }, (_, i) => i + 1).map((setNumber) => {
          const logged = isLogged(exercise.exerciseId, setNumber);
          const d = draftFor(drafts, exercise.exerciseId, setNumber, exercise);
          return (
            <div
              key={setNumber}
              className={`flex items-center gap-2.5 border-b border-line-2 px-3 py-2.5 last:border-b-0 ${
                logged ? "bg-moss/10" : ""
              }`}
            >
              <span className="w-5 shrink-0 text-center font-mono text-[12px] text-muted">
                {setNumber}
              </span>

              {bodyweight ? (
                <span className="flex-1 font-mono text-[12px] text-mist">bodyweight</span>
              ) : (
                <input
                  type="text"
                  inputMode="decimal"
                  aria-label={`${exercise.name} set ${setNumber} weight`}
                  value={d?.weight ?? ""}
                  placeholder={
                    exercise.targetWeight === null ? "find it" : String(exercise.targetWeight)
                  }
                  onChange={(e) => update(setNumber, "weight", e.target.value)}
                  disabled={disabled}
                  className="min-w-0 flex-1 rounded-[10px] border border-line bg-card-2 px-2.5 py-2.5 text-center font-mono text-[16px] font-semibold tabular-nums text-bone outline-none placeholder:font-normal placeholder:text-steel/60 disabled:opacity-50"
                />
              )}

              <input
                type="text"
                inputMode="numeric"
                aria-label={`${exercise.name} set ${setNumber} reps`}
                value={d?.reps ?? ""}
                placeholder={exercise.targetReps}
                onChange={(e) => update(setNumber, "reps", e.target.value)}
                disabled={disabled}
                className="w-[72px] shrink-0 rounded-[10px] border border-line bg-card-2 px-2 py-2.5 text-center font-mono text-[16px] font-semibold tabular-nums text-bone outline-none placeholder:font-normal placeholder:text-steel/60 disabled:opacity-50"
              />

              {/* Large tap target: this is pressed with one chalky thumb mid-session. */}
              <button
                type="button"
                onClick={() => {
                  if (logged) {
                    onUndo(exercise, setNumber);
                  } else {
                    onCommit(exercise, setNumber);
                    setRestUntil(Date.now() + exercise.restSec * 1000);
                  }
                }}
                disabled={disabled}
                aria-pressed={logged}
                aria-label={logged ? `Undo set ${setNumber}` : `Log set ${setNumber}`}
                className={`h-[46px] w-[52px] shrink-0 rounded-[10px] border text-center font-mono text-[18px] leading-none disabled:opacity-50 ${
                  logged
                    ? "border-moss bg-moss text-ink"
                    : "border-line bg-card-2 text-muted"
                }`}
              >
                {logged ? "✓" : "+"}
              </button>
            </div>
          );
        })}
      </div>

      {rest !== null && rest > 0 && (
        <div className="flex items-center justify-between gap-3 border-t border-clay/35 bg-clay/12 px-4 py-2.5">
          <span className="font-mono text-[12px] uppercase tracking-[0.1em] text-clay">
            Rest {Math.floor(rest / 60)}:{String(rest % 60).padStart(2, "0")}
          </span>
          <button
            type="button"
            onClick={() => setRestUntil(null)}
            className="rounded-full border border-clay/50 px-3 py-1 font-sans text-[11px] font-bold uppercase tracking-[0.08em] text-clay"
          >
            Skip
          </button>
        </div>
      )}
    </section>
  );
}

/**
 * Fixed to the bottom, so the clock and Finish are always reachable without scrolling.
 *
 * `pointer-events-none` on the bar with `auto` on its controls: a previous version of this
 * app's predecessor had a fixed rest bar swallowing taps on the last set row, and the user
 * was wrongly told it was a logging-discipline problem.
 */
function ClockBar({
  elapsedMs,
  budgetMin,
  overBudget,
  paused,
  pending,
  onTogglePause,
  onFinish,
}: {
  elapsedMs: number;
  budgetMin: number | null;
  overBudget: boolean;
  paused: boolean;
  pending: boolean;
  onTogglePause: () => void;
  onFinish: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const mins = Math.floor(elapsedMs / 60_000);
  const secs = Math.floor((elapsedMs % 60_000) / 1000);

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-10 flex justify-center px-4 pb-4">
      <div className="pointer-events-auto flex w-full max-w-md items-center gap-2.5 rounded-[16px] border border-line bg-surface-2/95 px-3 py-2.5 backdrop-blur">
        <div className="flex flex-1 flex-col">
          <span
            className={`font-mono text-[20px] font-semibold tabular-nums leading-none ${
              overBudget ? "text-clay" : "text-bone"
            }`}
          >
            {mins}:{String(secs).padStart(2, "0")}
          </span>
          <span className="mt-0.5 font-mono text-[10px] uppercase tracking-[0.1em] text-steel">
            {paused ? "paused" : budgetMin ? `of ${budgetMin} min` : "running"}
          </span>
        </div>

        <button
          type="button"
          onClick={onTogglePause}
          disabled={pending}
          className="rounded-full border border-line px-4 py-2.5 font-sans text-[12px] font-bold uppercase tracking-[0.08em] text-muted disabled:opacity-50"
        >
          {paused ? "Resume" : "Pause"}
        </button>

        {confirming ? (
          <button
            type="button"
            onClick={onFinish}
            disabled={pending}
            className="rounded-full bg-clay px-4 py-2.5 font-sans text-[12px] font-bold uppercase tracking-[0.08em] text-ink disabled:opacity-50"
          >
            {pending ? "…" : "Sure?"}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            disabled={pending}
            className="rounded-full bg-sage px-4 py-2.5 font-sans text-[12px] font-bold uppercase tracking-[0.08em] text-ink disabled:opacity-50"
          >
            Finish
          </button>
        )}
      </div>
    </div>
  );
}

function Recap({
  dow,
  sessionName,
  elapsedMs,
  budgetMin,
  sets,
  exercises,
}: {
  dow: string;
  sessionName: string;
  elapsedMs: number;
  budgetMin: number | null;
  sets: LoggedSet[];
  exercises: LoggerExercise[];
}) {
  const mins = Math.round(elapsedMs / 60_000);
  const volume = sets.reduce((a, s) => a + (s.weightLbs ?? 0) * (s.reps ?? 0), 0);
  const byExercise = exercises
    .map((ex) => ({
      name: ex.name,
      done: sets
        .filter((s) => s.exerciseId === ex.exerciseId)
        .sort((a, b) => a.setNumber - b.setNumber),
    }))
    .filter((x) => x.done.length > 0);

  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-5 px-5 pb-10 pt-8">
      <div className="flex flex-col gap-1.5">
        <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-moss">
          {dow} · done
        </span>
        <h1 className="font-display text-[30px] font-semibold uppercase leading-none tracking-[-0.03em] text-bone">
          {sessionName}
        </h1>
      </div>

      <div className="grid grid-cols-3 gap-2.5">
        <Stat value={`${mins}`} unit="min" sub={budgetMin ? `of ${budgetMin}` : ""} />
        <Stat value={String(sets.length)} unit="sets" sub="logged" />
        <Stat value={volume.toLocaleString()} unit="lbs" sub="volume" />
      </div>

      <div className="flex flex-col gap-[7px]">
        {byExercise.map((x) => (
          <div
            key={x.name}
            className="flex items-baseline justify-between gap-3 rounded-[12px] border border-line bg-card px-4 py-3"
          >
            <span className="text-[13.5px] text-bone">{x.name}</span>
            <span className="shrink-0 font-mono text-[12px] tabular-nums text-muted">
              {x.done.map((s) => `${s.weightLbs ?? "bw"}×${s.reps ?? "-"}`).join("  ")}
            </span>
          </div>
        ))}
      </div>

      <p className="text-[12.5px] leading-relaxed text-muted">
        Logged. Next week&apos;s plan will progress from these numbers.
      </p>
    </main>
  );
}

function Stat({ value, unit, sub }: { value: string; unit: string; sub: string }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-[12px] border border-line bg-card px-3 py-3">
      <span className="font-mono text-[20px] font-semibold tabular-nums leading-none text-bone">
        {value}
      </span>
      <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-muted">{unit}</span>
      {sub && <span className="font-mono text-[10px] text-steel">{sub}</span>}
    </div>
  );
}
