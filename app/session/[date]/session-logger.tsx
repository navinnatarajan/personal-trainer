"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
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
  setSessionExerciseOrder,
  setSessionRepresentative,
  swapSessionExercise,
  type ExerciseOption,
} from "./actions";
import { ExercisePicker } from "./exercise-picker";
import { draftFor, prefillReps, prefillWeight } from "./prefill";
import { scheduleRestCue, speak, stopSpeaking, unlockAudio } from "@/lib/audio/cue";
import { spokenRecap, type Tone } from "@/lib/coach/tone";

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
  /** False once the user says this session did not reflect their current capacity. */
  representative: boolean;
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
  tone,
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
  tone: Tone;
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
    // Unlock audio HERE, synchronously inside the tap, before any await.
    //
    // iOS will not play audio from a context that was not created during a user gesture,
    // and a beep scheduled on a suspended context is dropped silently — no error, nothing
    // to debug from. Moving this after the await would put it outside the gesture and
    // every rest cue for the session would be mute.
    unlockAudio();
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
        representative: true,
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
   * Which exercise is expanded.
   *
   * Null means "the first one with work left", computed at render rather than stored, so
   * finishing an exercise moves the open card along without an effect writing state. An
   * explicit tap pins it until the user taps another.
   */
  const [pinnedId, setPinnedId] = useState<string | null>(null);
  const [cuesOn, setCuesOn] = useState(true);

  const firstUndone =
    exercises.find((ex) => {
      const logged = sets.filter((s) => s.exerciseId === ex.exerciseId).length;
      return logged < ex.sets;
    }) ?? exercises[exercises.length - 1];
  const expandedId = pinnedId ?? firstUndone?.exerciseId ?? null;

  function doThisNext(ex: LoggerExercise) {
    if (!session) return;
    // One below the current minimum, so it lands first without renumbering everything.
    const next = Math.min(...exercises.map((e) => e.sortOrder)) - 1;
    setPinnedId(ex.exerciseId);
    startTransition(async () => {
      const res = await setSessionExerciseOrder({
        sessionId: session.id,
        exerciseId: ex.exerciseId,
        sortOrder: next,
      });
      if (!res.ok) {
        setError(res.error ?? "Could not reorder that.");
        return;
      }
      router.refresh();
    });
  }

  /*
   * Schedules the end-of-rest cue, cancelling any rest already running.
   *
   * The cancel matters: ticking the next set before the previous rest expires would
   * otherwise leave two beeps queued, and they would arrive during the set.
   */
  const cancelCue = useRef<(() => void) | null>(null);
  const onRestScheduled = useCallback(
    (sec: number) => {
      cancelCue.current?.();
      cancelCue.current = cuesOn ? scheduleRestCue(sec) : null;
    },
    [cuesOn],
  );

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
        tone={tone}
        sessionId={session?.id ?? null}
        representative={session?.representative ?? true}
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
              expanded={ex.exerciseId === expandedId}
              onExpand={() => setPinnedId(ex.exerciseId)}
              onDoThisNext={
                running && ex.exerciseId !== expandedId ? () => doThisNext(ex) : undefined
              }
              onRestScheduled={onRestScheduled}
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
          cuesOn={cuesOn}
          onToggleCues={() => setCuesOn((v) => !v)}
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
  expanded,
  onExpand,
  onDoThisNext,
  onRestScheduled,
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
  expanded: boolean;
  onExpand: () => void;
  /** Undefined for the exercise already open, where it would be a no-op. */
  onDoThisNext?: () => void;
  /** Called when a rest begins, with its length. Schedules the end-of-rest cue. */
  onRestScheduled: (sec: number) => void;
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

  const loggedHere = Array.from({ length: exercise.sets }, (_, i) => i + 1).filter((n) =>
    isLogged(exercise.exerciseId, n),
  ).length;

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

  const complete = loggedHere >= exercise.sets;

  /*
   * Collapsed: one line. The density complaint and the "I need to reorder" complaint are
   * the same complaint — four fully expanded cards is a wall, and finding the lift you are
   * actually doing means scrolling past three you are not. Only the exercise in hand is
   * open, so the page is a short list with one working area.
   */
  if (!expanded) {
    return (
      <section
        className={`overflow-hidden rounded-[16px] border bg-card ${
          complete ? "border-moss/40" : "border-line"
        }`}
      >
        <button
          type="button"
          onClick={onExpand}
          className="flex w-full items-center gap-3 px-4 py-3.5 text-left"
        >
          <span className="min-w-0 flex-1">
            <span className="flex items-baseline gap-2">
              <span className="truncate text-[14.5px] font-semibold text-bone">
                {exercise.name}
              </span>
              {exercise.addedInSession && (
                <span className="shrink-0 font-mono text-[10px] uppercase tracking-[0.1em] text-sage">
                  added
                </span>
              )}
            </span>
            <span className="mt-0.5 block font-mono text-[11.5px] tabular-nums text-muted">
              {exercise.targetWeight === null
                ? bodyweight
                  ? "bodyweight"
                  : "find it"
                : `${exercise.targetWeight} lb`}
              {" · "}
              {exercise.sets} × {exercise.targetReps}
            </span>
          </span>
          <span
            className={`shrink-0 font-mono text-[12px] tabular-nums ${
              complete ? "text-moss" : loggedHere > 0 ? "text-bone" : "text-steel"
            }`}
          >
            {complete ? "done" : `${loggedHere}/${exercise.sets}`}
          </span>
        </button>

        {onDoThisNext && !complete && (
          <div className="flex justify-end border-t border-line-2 px-4 py-2">
            <button
              type="button"
              onClick={onDoThisNext}
              disabled={disabled}
              className="font-mono text-[11px] uppercase tracking-[0.1em] text-muted active:text-sage disabled:opacity-50"
            >
              Do this next ↑
            </button>
          </div>
        )}
      </section>
    );
  }

  return (
    <section className="overflow-hidden rounded-[16px] border border-sage/45 bg-card">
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
                    // Scheduled here, in the same tap, because the cue's timing is known
                    // the instant the rest starts. Nothing needs to watch the clock.
                    onRestScheduled(exercise.restSec);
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
  cuesOn,
  onToggleCues,
}: {
  elapsedMs: number;
  budgetMin: number | null;
  overBudget: boolean;
  paused: boolean;
  pending: boolean;
  onTogglePause: () => void;
  onFinish: () => void;
  cuesOn: boolean;
  onToggleCues: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const mins = Math.floor(elapsedMs / 60_000);
  const secs = Math.floor((elapsedMs % 60_000) / 1000);

  /*
   * The bar is a progress bar now.
   *
   * It previously sat at bg-surface-2/95 with the time in text-bone — both a half-step
   * from the page background, which is why it vanished. Rather than just making it
   * louder, the fill carries the one number the bar was missing: how much of the budget
   * is left. Saturation that also means something.
   */
  const pct =
    budgetMin === null ? 0 : Math.min(100, (elapsedMs / (budgetMin * 60_000)) * 100);

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-10 flex justify-center px-4 pb-4">
      <div
        className={`pointer-events-auto relative flex w-full max-w-md items-center gap-2.5 overflow-hidden rounded-[16px] border bg-ink px-3 py-2.5 shadow-card ${
          overBudget ? "border-clay" : paused ? "border-steel" : "border-sage/70"
        }`}
      >
        {/* Behind the controls, and inert: the bar is a readout, not a scrubber. */}
        <div
          aria-hidden
          className={`pointer-events-none absolute inset-y-0 left-0 transition-[width] duration-700 ease-out ${
            overBudget ? "bg-clay/25" : paused ? "bg-steel/20" : "bg-sage/20"
          }`}
          style={{ width: `${pct}%` }}
        />

        <div className="relative flex flex-1 flex-col">
          <span
            className={`font-mono text-[20px] font-semibold tabular-nums leading-none ${
              overBudget ? "text-clay" : paused ? "text-muted" : "text-sage"
            }`}
          >
            {mins}:{String(secs).padStart(2, "0")}
          </span>
          <span className="mt-0.5 font-mono text-[10px] uppercase tracking-[0.1em] text-steel">
            {paused
              ? "paused"
              : overBudget && budgetMin
                ? `${mins - budgetMin} min over`
                : budgetMin
                  ? `of ${budgetMin} min`
                  : "running"}
          </span>
        </div>

        <button
          type="button"
          onClick={onToggleCues}
          aria-pressed={cuesOn}
          aria-label={cuesOn ? "Turn rest sound off" : "Turn rest sound on"}
          className={`relative rounded-full border px-2.5 py-2.5 font-mono text-[13px] leading-none ${
            cuesOn ? "border-sage/60 text-sage" : "border-line text-steel"
          }`}
        >
          {cuesOn ? "♪" : "✕"}
        </button>

        <button
          type="button"
          onClick={onTogglePause}
          disabled={pending}
          className="relative rounded-full border border-line px-4 py-2.5 font-sans text-[12px] font-bold uppercase tracking-[0.08em] text-muted disabled:opacity-50"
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
  tone,
  sessionId,
  representative,
}: {
  dow: string;
  sessionName: string;
  elapsedMs: number;
  budgetMin: number | null;
  sets: LoggedSet[];
  exercises: LoggerExercise[];
  tone: Tone;
  sessionId: string | null;
  representative: boolean;
}) {
  const [repFlag, setRepFlag] = useState(representative);
  const [speaking, setSpeaking] = useState(false);
  const [pending, startTransition] = useTransition();
  const mins = Math.round(elapsedMs / 60_000);
  const prescribed = exercises.reduce((a, e) => a + e.sets, 0);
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
        <Stat value={String(sets.length)} unit="sets" sub={`of ${prescribed}`} />
        {/*
          Volume was here and is deliberately gone: "that metric doesn't mean anything to a
          normal person". Exercises touched is actionable — it says whether the session was
          the one that was planned.
        */}
        <Stat
          value={String(byExercise.length)}
          unit={byExercise.length === 1 ? "lift" : "lifts"}
          sub={`of ${exercises.length}`}
        />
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

      {/*
        The spoken summary. SpeechSynthesis is free, offline and needs no key — the voice
        is robotic, which is the honest trade for no infrastructure. Scoped to the recap on
        purpose: a summary read once is useful, narration during a session is noise.
      */}
      <button
        type="button"
        onClick={() => {
          if (speaking) {
            stopSpeaking();
            setSpeaking(false);
            return;
          }
          const hitTarget = byExercise
            .filter((x) => {
              const ex = exercises.find((e) => e.name === x.name);
              if (!ex || x.done.length < ex.sets) return false;
              const target = Number(prefillReps(ex.targetReps));
              if (!Number.isFinite(target) || target <= 0) return false;
              return x.done.every((s) => (s.reps ?? 0) >= target);
            })
            .map((x) => x.name);
          const skipped = exercises
            .filter((e) => !byExercise.some((x) => x.name === e.name))
            .map((e) => e.name);
          setSpeaking(true);
          speak(spokenRecap(tone, { sets: sets.length, minutes: mins, budgetMin, hitTarget, skipped }));
        }}
        className="rounded-[12px] border border-line bg-card px-4 py-3 font-mono text-[12px] uppercase tracking-[0.1em] text-muted active:border-sage active:text-sage"
      >
        {speaking ? "Stop" : "Read it out"}
      </button>

      {/*
        The flag that stops a light session becoming the working weight. Offered here
        because this is the one moment the user knows whether the session reflected what
        they can actually do — asked later, it is a memory test.
      */}
      {sessionId && (
        <button
          type="button"
          disabled={pending}
          onClick={() => {
            const next = !repFlag;
            setRepFlag(next);
            startTransition(async () => {
              await setSessionRepresentative({ sessionId, representative: next });
            });
          }}
          className={`rounded-[12px] border px-4 py-3 text-left text-[13px] leading-snug disabled:opacity-60 ${
            repFlag ? "border-line bg-card text-muted" : "border-clay/60 bg-clay/10 text-bone"
          }`}
        >
          <span className="font-mono text-[11px] uppercase tracking-[0.1em]">
            {repFlag ? "Counts towards progression" : "Not counted towards progression"}
          </span>
          <span className="mt-1 block">
            {repFlag
              ? "Tap if this was a deliberately easy session — ill, crowded gym, short on time. Next week will then progress from your last normal session instead."
              : "Next week will progress from your last normal session, not this one."}
          </span>
        </button>
      )}

      <p className="text-[12.5px] leading-relaxed text-muted">
        {repFlag
          ? "Logged. Next week's plan will progress from these numbers."
          : "Logged, and kept out of the progression maths."}
      </p>

      <Link
        href="/"
        className="rounded-[12px] border border-sage bg-sage px-4 py-3.5 text-center font-sans text-[13px] font-bold uppercase tracking-[0.08em] text-ink"
      >
        Done
      </Link>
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
