"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import Link from "next/link";

import { commitPlan, discardDraft, planStatus, requestPlan } from "./actions";
import type { PlanIntent, WeekDayInput } from "./actions";
import type { GenerationStatus } from "@/lib/coach/run-generation";
import type { RebuildInfo } from "./actions";
import { SessionCard, type SessionSummary } from "@/components/session-card";
import { ExercisePicker } from "@/app/session/[date]/exercise-picker";
import { exerciseOptions, type ExerciseOption } from "@/app/session/[date]/actions";
import { addPlanExercise, swapPlanExercise } from "./actions";

const DOW_LABEL: Record<number, string> = {
  1: "Monday", 2: "Tuesday", 3: "Wednesday", 4: "Thursday",
  5: "Friday", 6: "Saturday", 7: "Sunday",
};

/** Measured generation time is ~70s, so the progress copy is paced against that. */
const EXPECTED_SEC = 75;
const POLL_MS = 3000;

/** Seven days, in weekday order, from whatever the standing preference holds. */
function initialDays(standing: ReadonlyArray<WeekDayInput>): WeekDayInput[] {
  const byDow = new Map(standing.map((d) => [d.dow, d]));
  return [1, 2, 3, 4, 5, 6, 7].map((dow) => {
    const d = byDow.get(dow);
    return {
      dow,
      canTrain: d?.canTrain ?? false,
      activities: d?.activities ?? [],
      // A day they can train with no length set still needs one to compute with, and 45
      // is the middle of the offered range rather than a number derived from nothing.
      durationMin: d?.canTrain ? (d.durationMin ?? 45) : (d?.durationMin ?? null),
    };
  });
}

export function PlanScreen({
  initialStatus,
  checkinDow,
  standingDays,
  savedNotes,
  savedDays,
  checkin,
  rebuild,
}: {
  initialStatus: GenerationStatus | null;
  checkinDow: number;
  /** The user's usual week, from day_preferences. Prefills the editor; never written to. */
  standingDays: WeekDayInput[];
  /**
   * What the user already said at this check-in, if they have.
   *
   * These exist because their absence destroyed one. `notes` was `useState("")` and the
   * day editor started from the standing preference, so a regenerate after any page load
   * sent an empty note and the default week — and the action's upsert overwrote the real
   * check-in with them. The plan then ignored a PT day and a travel day, which looked like
   * the model failing rather than the input being gone.
   */
  savedNotes: string;
  savedDays: WeekDayInput[] | null;
  /**
   * Whether a check-in is available, and what it would build.
   *
   * Computed server-side by the same helper the Lift screen uses. Lift was saying
   * "check-in is 1 day overdue" and linking here, where there was no way to check in at
   * all — the two screens have to be reading one rule.
   */
  checkin: {
    due: boolean;
    daysAway: number;
    planExhausted: boolean;
    /** The week a check-in would plan, e.g. "Mon 7 – Sun 13 Dec". */
    nextSpan: string;
  };
  rebuild: RebuildInfo | null;
}) {
  const [status, setStatus] = useState(initialStatus);
  const [notes, setNotes] = useState(savedNotes);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [committed, setCommitted] = useState(false);
  // Opens the check-in form over a live week. Before this there was no route from a
  // committed week to a check-in: `CheckIn` rendered only when `!status`, so once a plan
  // was active the Plan tab offered nothing but a link back to Lift.
  const [checkingIn, setCheckingIn] = useState(false);
  // How far the staged generation has got, so the wait shows movement rather than a
  // number counting upwards with nothing behind it.
  const [progress, setProgress] = useState<{ step: number; total: number } | null>(null);
  // The stored override wins over the standing preference: it is what the user chose for
  // this particular week, and it is the thing a regenerate must not quietly discard.
  const baseline = initialDays(savedDays ?? standingDays);
  const [days, setDays] = useState<WeekDayInput[]>(baseline);
  const daysChanged = JSON.stringify(days) !== JSON.stringify(baseline);

  const generating = status?.status === "generating";

  /** Fetches the current status once. */
  const poll = useCallback(async () => {
    const next = await planStatus();
    setStatus(next);
    return next;
  }, []);

  // An interval rather than a self-scheduling timeout: the function does not need to
  // reference itself, and the effect's cleanup is the single place polling stops. The
  // server computes elapsed time from generation_started_at, so a reopened tab picks up
  // mid-generation rather than starting its own clock.
  useEffect(() => {
    if (!generating) return;
    const id = setInterval(() => void poll(), POLL_MS);
    return () => clearInterval(id);
  }, [generating, poll]);

  /**
   * Creates the row, then asks the route handler to do the work.
   *
   * The second half is the part that was missing. The action used to leave the generation
   * running as a detached promise, which the platform kills the moment the action
   * responds — so the row stayed `generating` and this screen counted upwards for
   * twenty-one minutes on a job that takes under two.
   *
   * The fetch is deliberately not awaited before polling starts: the user should see
   * progress immediately, and the route keeps running server-side even if they navigate
   * away. Its eventual answer is only used to surface an error the row could not record.
   */
  function drive(intent: PlanIntent) {
    setError(null);
    startTransition(async () => {
      const res = await requestPlan(notes, days, intent);
      if (!res.ok) {
        setError(res.error ?? "Could not start generating.");
        return;
      }

      void runStages();
      await poll();
    });
  }

  /**
   * Drives the staged generation, one request per stage.
   *
   * The host caps a function at 60 seconds and a full generation is 89–108s, so a single
   * request cannot finish it. Each call does one step and says how far along it is; this
   * loops until done.
   *
   * Bounded by `MAX_STEPS` rather than `while (!done)`: a server that kept answering
   * "not done" would otherwise spin forever, and the honest failure is better than a tab
   * quietly hammering an endpoint.
   */
  const runStages = useCallback(async () => {
    const MAX_STEPS = 14;
    for (let i = 0; i < MAX_STEPS; i++) {
      let body: { ok?: boolean; done?: boolean; step?: number; total?: number; error?: string };
      try {
        const r = await fetch("/api/plan/generate", { method: "POST" });
        body = await r.json().catch(() => ({}));
        if (!r.ok) {
          // The row records its own failures; only speak up if it did not.
          const latest = await planStatus();
          if (latest?.status === "generating" || latest === null) {
            setError(body.error ?? "Generation stopped unexpectedly. Try again.");
          }
          await poll();
          return;
        }
      } catch {
        // A dropped connection says nothing about the server, and the next step resumes
        // from the row rather than starting over. Polling is the authority.
        await poll();
        return;
      }

      setProgress(
        body.step && body.total ? { step: body.step, total: body.total } : null,
      );
      await poll();
      if (body.done) return;
    }
    setError("Generation did not finish. Reload and try again.");
  }, [poll]);

  function generate() {
    // A check-in: it ends the week you are in and asks for the next one. Never blocked by
    // logged work, which is the normal state of a week that is finishing.
    drive("checkin");
  }

  function commit() {
    if (!status) return;
    setError(null);
    startTransition(async () => {
      const res = await commitPlan(status.weekPlanId);
      if (!res.ok) {
        setError(res.error ?? "Could not commit the plan.");
        return;
      }
      setCommitted(true);
      await poll();
    });
  }

  /**
   * Rebuild the week that is already live.
   *
   * Deliberately not routed through `discard`: that calls `discardDraft`, which only
   * deletes rows with status `draft` or `failed`, so on a committed week it matched
   * nothing and returned ok — a silent no-op that happened to work because `requestPlan`
   * discards the old rows itself. Relying on that is the kind of thing that breaks when
   * someone later makes the no-op an error.
   */
  function rebuildWeek() {
    setStatus(null);
    drive("rebuild");
  }

  function discard(
    regenerate: boolean,
    correction?: string,
    intent: PlanIntent = "checkin",
  ) {
    if (!status) return;
    setError(null);
    startTransition(async () => {
      const res = await discardDraft(status.weekPlanId);
      if (!res.ok) {
        setError(res.error ?? "Could not discard that plan.");
        return;
      }
      setStatus(null);
      if (regenerate) {
        const withCorrection = correction?.trim()
          ? `${notes}\n\nChange from the last version: ${correction.trim()}`.trim()
          : notes;
        // Days passed here too: a regenerate is the same week re-planned, and the editor
        // still holds what was chosen. Omitting them would leave the stored override and
        // the screen free to disagree.
        const again = await requestPlan(withCorrection, days, intent);
        if (!again.ok) {
          setError(again.error ?? "Could not start generating.");
          return;
        }
        // Same two-step as `drive`: the row exists, now something has to do the work.
        void fetch("/api/plan/generate", { method: "POST" })
          .then(() => poll())
          .catch(() => poll());
        await poll();
      }
    });
  }

  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col px-5 pb-10 pt-6">
      <header className="flex items-baseline justify-between">
        <span className="font-mono text-[11px] font-bold uppercase tracking-[0.16em] text-steel">
          Plan
        </span>
        {status && (
          <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-steel">
            Week {status.weekNumber}
          </span>
        )}
      </header>

      <div className="mt-6 flex flex-col gap-5">
        {(status?.status === "active" || committed) && status?.plan && !checkingIn && (
          <Committed
            status={status}
            rebuild={rebuild}
            checkin={checkin}
            onCheckIn={() => setCheckingIn(true)}
            // Rebuild means *this* week. Without the intent it dropped the user on the
            // check-in screen, where pressing the only button there planned next week
            // instead — silently, and looking like it had worked.
            onRebuild={rebuildWeek}
          />
        )}

        {(!status || checkingIn) && (
          <CheckIn
            notes={notes}
            setNotes={setNotes}
            days={days}
            setDays={setDays}
            daysChanged={daysChanged}
            onGenerate={generate}
            pending={pending}
            checkinDow={checkinDow}
            // Only when a live week is being closed by this check-in. Without a plan there
            // is nothing to close and saying so would be noise.
            closing={
              checkingIn && status?.plan
                ? { weekNumber: status.weekNumber ?? null, nextSpan: checkin.nextSpan }
                : null
            }
            onCancel={checkingIn ? () => setCheckingIn(false) : null}
          />
        )}

        {status?.status === "generating" && (
          <Generating elapsedSec={status.elapsedSec ?? 0} progress={progress} />
        )}

        {status?.status === "failed" && (
          <Failed
            message={status.error}
            onRetry={() => discard(true)}
            onStartOver={() => discard(false)}
            pending={pending}
          />
        )}

        {status?.status === "draft" && status.plan && (
          <Review
            status={status}
            onCommit={commit}
            onRegenerate={(correction) => discard(true, correction)}
            pending={pending}
            onEdited={poll}
          />
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="mt-5 rounded-[12px] border border-alert/40 bg-alert-soft px-4 py-3"
        >
          <p className="text-[13px] leading-relaxed text-alert">{error}</p>
        </div>
      )}
    </main>
  );
}

// ---------------------------------------------------------------------------

function CheckIn({
  notes,
  setNotes,
  days,
  setDays,
  daysChanged,
  onGenerate,
  pending,
  checkinDow,
  closing = null,
  onCancel = null,
}: {
  notes: string;
  setNotes: (v: string) => void;
  days: WeekDayInput[];
  setDays: (v: WeekDayInput[]) => void;
  daysChanged: boolean;
  onGenerate: () => void;
  pending: boolean;
  checkinDow: number;
  /** Set when this check-in will close a live week, so the screen can say which. */
  closing?: { weekNumber: number | null; nextSpan: string } | null;
  onCancel?: (() => void) | null;
}) {
  return (
    <>
      <div className="flex flex-col gap-2">
        <h1 className="font-display text-[27px] font-semibold uppercase leading-[1.05] tracking-[-0.025em] text-bone">
          Build next week
        </h1>
        <p className="text-[13px] leading-relaxed text-muted">
          {closing
            ? `This closes week ${closing.weekNumber ?? ""} and plans ${closing.nextSpan}.`
            : `Your check-in day is ${DOW_LABEL[checkinDow]}.`}{" "}
          Everything the coach needs is already in your logs — the box below is only for
          what it cannot know.
        </p>
        {/* Said plainly, because it is the one irreversible part: the week being closed
            keeps its logged sets and its prescriptions, so nothing is lost, but it stops
            being the week the app is working on. */}
        {closing && (
          <p className="text-[12.5px] leading-relaxed text-muted">
            Week {closing.weekNumber ?? ""} keeps everything you logged against it. Closing
            it just means the app stops treating it as the current week.
          </p>
        )}
      </div>

      <WeekDays days={days} setDays={setDays} changed={daysChanged} />

      <div className="flex flex-col gap-[7px]">
        <span className="font-sans text-[10px] font-bold uppercase tracking-[0.12em] text-muted">
          Anything else about this week?
        </span>
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={5}
          placeholder="Shoulder's cranky on overhead pressing. Hotel gym — dumbbells and cables only. Volleyball Thursday."
          className="w-full rounded-[12px] border border-line bg-card-2 px-3 py-3 font-sans text-[14px] leading-relaxed text-bone placeholder:text-steel/70"
        />
        <p className="text-[12px] leading-relaxed text-muted">
          Injuries, soreness, a borrowed gym, events. Days and session lengths are set
          above — this is for everything that has no box. A stated injury outranks an
          earned weight increase.
        </p>
      </div>

      <button
        type="button"
        onClick={onGenerate}
        disabled={pending}
        className="min-h-[52px] w-full rounded-full bg-sage px-5 font-sans text-[14px] font-bold uppercase tracking-[0.1em] text-ink disabled:opacity-60"
      >
        {pending ? "Starting…" : closing ? "Close the week and build the next" : "Build my week"}
      </button>

      {onCancel && (
        <button
          type="button"
          onClick={onCancel}
          disabled={pending}
          className="min-h-[44px] w-full rounded-full border border-line px-5 font-sans text-[12px] font-bold uppercase tracking-[0.08em] text-muted disabled:opacity-60"
        >
          Not yet
        </button>
      )}
      <p className="text-center text-[12px] text-steel">
        Takes about a minute. You can close this and come back.
      </p>
    </>
  );
}

const DURATIONS = [30, 45, 60, 75, 90] as const;

/**
 * The activities a day can carry, in the order they matter for programming.
 *
 * PT first because it is the one the coach has a standing rule about, and because it was
 * the input the app had no way to accept — it could only be typed into the notes box,
 * where a regenerate destroyed it.
 */
const ACTIVITY_KINDS = [
  { kind: "pt", label: "PT" },
  { kind: "sport", label: "Sport" },
  { kind: "cardio", label: "Cardio" },
  { kind: "walk", label: "Walk" },
  { kind: "other", label: "Other" },
] as const;

/**
 * This week's days, prefilled from the standing preference.
 *
 * Structured rather than prose because the planner computes with these: the split
 * recommendation and the capacity advice both come from day count and session length, and
 * a sentence in the notes could not reach them — it would be honoured in the exercise
 * selection while the advice was still being computed from a normal week.
 *
 * Everything here is scoped to the coming week. The copy says so, and the action writes to
 * `checkins` rather than `day_preferences`, so changing a day for a travel week does not
 * quietly redefine how the user usually trains.
 */
function WeekDays({
  days,
  setDays,
  changed,
}: {
  days: WeekDayInput[];
  setDays: (v: WeekDayInput[]) => void;
  changed: boolean;
}) {
  const [openDow, setOpenDow] = useState<number | null>(null);

  const set = (dow: number, patch: Partial<WeekDayInput>) =>
    setDays(days.map((d) => (d.dow === dow ? { ...d, ...patch } : d)));

  const toggleActivity = (dow: number, kind: string) => {
    const day = days.find((d) => d.dow === dow);
    const current = day?.activities ?? [];
    const has = current.some((a) => a.kind === kind);
    set(dow, {
      activities: has
        ? current.filter((a) => a.kind !== kind)
        : [...current, { kind, name: ACTIVITY_KINDS.find((k) => k.kind === kind)!.label }],
    });
  };

  const training = days.filter((d) => d.canTrain);
  const total = training.reduce((a, d) => a + (d.durationMin ?? 0), 0);
  const activityCount = days.reduce((a, d) => a + (d.activities?.length ?? 0), 0);

  return (
    <div className="flex flex-col gap-[7px]">
      <span className="font-sans text-[10px] font-bold uppercase tracking-[0.12em] text-muted">
        Days this week
      </span>

      <div className="flex flex-col gap-1.5 rounded-[12px] border border-line bg-card p-2">
        {days.map((d) => {
          const acts = d.activities ?? [];
          const open = openDow === d.dow;
          return (
            <div key={d.dow} className="flex flex-col gap-1">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => set(d.dow, { canTrain: !d.canTrain })}
                  aria-pressed={d.canTrain}
                  className={`flex min-h-[44px] w-[62px] shrink-0 items-center justify-center rounded-[10px] border font-sans text-[12px] font-bold uppercase tracking-[0.06em] ${
                    d.canTrain
                      ? "border-sage bg-sage/15 text-sage"
                      : "border-line bg-card-2 text-steel"
                  }`}
                >
                  {DOW_LABEL[d.dow]}
                </button>

                {d.canTrain ? (
                  <div className="flex min-w-0 flex-1 gap-1">
                    {DURATIONS.map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => set(d.dow, { durationMin: m })}
                        aria-pressed={d.durationMin === m}
                        className={`min-h-[44px] flex-1 rounded-[10px] border font-mono text-[12px] tabular-nums ${
                          d.durationMin === m
                            ? "border-bone bg-card-2 text-bone"
                            : "border-line text-steel"
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                ) : (
                  <span className="flex min-h-[44px] flex-1 items-center px-1 text-[12.5px] text-steel">
                    Not training
                  </span>
                )}

                {/* Available on every day, training or not — PT on a rest day is the case
                    that matters most and the one the app could not express. */}
                <button
                  type="button"
                  onClick={() => setOpenDow(open ? null : d.dow)}
                  aria-expanded={open}
                  className={`flex min-h-[44px] w-[44px] shrink-0 items-center justify-center rounded-[10px] border font-mono text-[15px] ${
                    acts.length
                      ? "border-clay bg-clay/15 text-clay"
                      : "border-line text-steel"
                  }`}
                  aria-label={`Other activity on ${DOW_LABEL[d.dow]}`}
                >
                  {acts.length ? acts.length : "+"}
                </button>
              </div>

              {acts.length > 0 && !open && (
                <span className="pl-[70px] font-mono text-[10px] uppercase tracking-[0.08em] text-clay">
                  {acts.map((a) => a.name).join(", ")}
                </span>
              )}

              {open && (
                <div className="ml-[70px] flex flex-wrap gap-1 rounded-[10px] border border-line bg-card-2 p-1.5">
                  {ACTIVITY_KINDS.map((k) => {
                    const on = acts.some((a) => a.kind === k.kind);
                    return (
                      <button
                        key={k.kind}
                        type="button"
                        onClick={() => toggleActivity(d.dow, k.kind)}
                        aria-pressed={on}
                        className={`min-h-[36px] rounded-full border px-3 font-sans text-[11px] font-bold uppercase tracking-[0.06em] ${
                          on ? "border-clay bg-clay/20 text-clay" : "border-line text-muted"
                        }`}
                      >
                        {k.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <p className="text-[12px] leading-relaxed text-muted">
        {training.length === 0
          ? "No training days selected — the coach will plan a rest week and say why."
          : `${training.length} ${training.length === 1 ? "day" : "days"}, ${total} min total.`}
        {activityCount > 0
          ? ` ${activityCount} other ${activityCount === 1 ? "activity" : "activities"} — the coach programs around them.`
          : ""}{" "}
        {changed ? (
          <span className="text-clay">
            Changed for this week only. Your usual week is untouched.
          </span>
        ) : (
          "Prefilled from your usual week. Change any of it just for this week."
        )}
      </p>
    </div>
  );
}

function Generating({
  elapsedSec,
  progress,
}: {
  elapsedSec: number;
  /** Real progress from the staged generation, null before the first step returns. */
  progress: { step: number; total: number } | null;
}) {
  /*
   * Real progress where there is any.
   *
   * This used to infer a stage from the clock — "if elapsed < 8s we must be reading the
   * logs" — which was a guess dressed as information, and it had no way to be right once
   * the work became a sequence of steps. The server now says which step it finished out of
   * how many, and that is what the bar shows. The clock stays as the fallback for the
   * window before the first step answers.
   */
  const pct = progress
    ? Math.round((progress.step / progress.total) * 100)
    : Math.min(20, Math.round((elapsedSec / EXPECTED_SEC) * 100));

  const label = !progress
    ? "Reading your logs"
    : progress.step === 1
      ? "Shaping the week"
      : progress.step >= progress.total
        ? "Writing the coaching notes"
        : `Building session ${progress.step - 1} of ${progress.total - 2}`;

  const overdue = elapsedSec > EXPECTED_SEC * 1.6;

  return (
    <div className="flex flex-col gap-4">
      <h1 className="font-display text-[27px] font-semibold uppercase leading-[1.05] tracking-[-0.025em] text-bone">
        Building your week
      </h1>

      <div className="h-[6px] w-full overflow-hidden rounded-full bg-line">
        <div
          className="h-full rounded-full bg-sage transition-[width] duration-500 ease-out"
          style={{ width: `${pct}%` }}
        />
      </div>

      <div className="flex items-baseline justify-between">
        <span className="text-[13px] text-bone">{label}…</span>
        <span className="font-mono text-[12px] tabular-nums text-steel">
          {progress ? `${progress.step}/${progress.total}` : `${elapsedSec}s`}
        </span>
      </div>

      <p className="text-[12px] leading-relaxed text-muted">
        {overdue
          ? "Taking longer than usual. It is still running, and each step is saved as it finishes — leaving this page costs at most one step."
          : "Built one step at a time, and each step is saved. Closing this page will not lose the ones already done."}
      </p>
    </div>
  );
}

function Failed({
  message,
  onRetry,
  onStartOver,
  pending,
}: {
  message: string | null;
  onRetry: () => void;
  onStartOver: () => void;
  pending: boolean;
}) {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="font-display text-[27px] font-semibold uppercase leading-[1.05] tracking-[-0.025em] text-bone">
        That did not work
      </h1>
      <div className="rounded-[12px] border border-alert/40 bg-alert-soft px-4 py-3">
        <p className="text-[13px] leading-relaxed text-alert">
          {message ?? "Generation failed for an unknown reason."}
        </p>
      </div>
      <p className="text-[13px] leading-relaxed text-muted">
        Nothing was saved and nothing was charged for a plan you did not get.
      </p>
      <div className="flex gap-3">
        <button
          type="button"
          onClick={onStartOver}
          disabled={pending}
          className="flex-1 rounded-full border border-line px-5 py-3.5 font-sans text-[13px] font-semibold uppercase tracking-[0.1em] text-muted disabled:opacity-50"
        >
          Start over
        </button>
        <button
          type="button"
          onClick={onRetry}
          disabled={pending}
          className="flex-1 rounded-full bg-sage px-5 py-3.5 font-sans text-[14px] font-bold uppercase tracking-[0.1em] text-ink disabled:opacity-60"
        >
          {pending ? "Retrying…" : "Try again"}
        </button>
      </div>
    </div>
  );
}

function Review({
  status,
  onCommit,
  onRegenerate,
  pending,
  onEdited,
}: {
  status: GenerationStatus;
  onCommit: () => void;
  onRegenerate: (correction?: string) => void;
  pending: boolean;
  /** Refetches the plan after an edit; the overlay is applied server-side. */
  onEdited: () => Promise<unknown>;
}) {
  const [asking, setAsking] = useState(false);
  const [correction, setCorrection] = useState("");
  const [editing, startEdit] = useTransition();
  const [editError, setEditError] = useState<string | null>(null);
  const [picker, setPicker] = useState<
    { mode: "add"; date: string } | { mode: "swap"; date: string; exerciseName: string } | null
  >(null);
  const [options, setOptions] = useState<ExerciseOption[] | null>(null);
  const [loadingOptions, setLoadingOptions] = useState(false);
  const plan = status.plan!;

  function openPicker(next: NonNullable<typeof picker>) {
    setEditError(null);
    setPicker(next);
    if (options === null && !loadingOptions) {
      setLoadingOptions(true);
      void exerciseOptions()
        .then(setOptions)
        .catch(() => setEditError("Could not read your exercise history. Try again."))
        .finally(() => setLoadingOptions(false));
    }
  }

  function pick(option: ExerciseOption) {
    if (!picker) return;
    const current = picker;
    const session = plan.sessions.find((x) => x.date === current.date);
    setPicker(null);
    startEdit(async () => {
      let res;
      if (current.mode === "add") {
        res = await addPlanExercise({
          weekPlanId: status.weekPlanId,
          sessionDate: current.date,
          option,
          sets: 3,
        });
      } else {
        // The plan names exercises, the database keys them by id, so the outgoing lift's
        // id is resolved from the library the picker already loaded rather than threading
        // ids through raw_plan.
        const out = (options ?? []).find((o) => o.name === current.exerciseName);
        if (!out) {
          setEditError(
            `${current.exerciseName} is not in your exercise library any more, so it cannot be swapped.`,
          );
          return;
        }
        const old = session?.exercises.find((e) => e.name === current.exerciseName);
        res = await swapPlanExercise({
          weekPlanId: status.weekPlanId,
          sessionDate: current.date,
          outExerciseId: out.exerciseId,
          option,
          sets: old?.sets ?? 3,
          restSec: old?.rest_sec ?? 60,
        });
      }
      if (!res.ok) {
        setEditError(res.error ?? "That did not work. Try again.");
        return;
      }
      await onEdited();
    });
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-sage">
          Review before committing
        </span>
        <h1 className="font-display text-[25px] font-semibold uppercase leading-[1.08] tracking-[-0.025em] text-bone">
          {plan.headline}
        </h1>
      </div>

      {status.source === "fallback" && (
        <div className="rounded-[12px] border border-clay/45 bg-clay/12 px-4 py-3">
          <p className="text-[12px] font-bold uppercase tracking-[0.04em] text-clay">
            Built without the coach
          </p>
          <p className="mt-1 text-[12px] leading-relaxed text-muted">
            The weights are right but the exercise selection is mechanical, and there are no
            real coaching notes. Worth regenerating when you can.
          </p>
        </div>
      )}

      <WeekNote text={plan.week_note} />

      {status.warnings.length > 0 && (
        <div className="flex flex-col gap-[6px]">
          {status.warnings.map((w) => (
            <p
              key={w}
              className="rounded-[10px] border border-clay/35 bg-clay/10 px-3 py-2 font-mono text-[11.5px] leading-relaxed text-clay"
            >
              {w}
            </p>
          ))}
        </div>
      )}

      {/* First day open, rest collapsed: reviewing four full sessions at once is a wall
          on a phone, and a wall gets scrolled past rather than read. */}
      {plan.sessions.map((s, i) => (
        <SessionCard
          key={`${s.dow}-${s.date}`}
          session={toSummary(s)}
          defaultOpen={i === 0}
          onSwapExercise={(exerciseName) =>
            openPicker({ mode: "swap", date: s.date, exerciseName })
          }
          onAddExercise={() => openPicker({ mode: "add", date: s.date })}
          busy={editing || pending}
        />
      ))}

      {asking ? (
        <div className="flex flex-col gap-[7px]">
          <span className="font-sans text-[10px] font-bold uppercase tracking-[0.12em] text-muted">
            What should change?
          </span>
          <textarea
            value={correction}
            onChange={(e) => setCorrection(e.target.value)}
            rows={3}
            placeholder="Too much pressing on Monday. Move legs off Thursday."
            className="w-full rounded-[12px] border border-line bg-card-2 px-3 py-3 font-sans text-[14px] leading-relaxed text-bone placeholder:text-steel/70"
          />
          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => setAsking(false)}
              disabled={pending}
              className="rounded-full border border-line px-4 py-3 font-sans text-[13px] font-semibold uppercase tracking-[0.08em] text-muted disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => onRegenerate(correction)}
              disabled={pending || !correction.trim()}
              className="flex-1 rounded-full bg-sage px-5 py-3 font-sans text-[14px] font-bold uppercase tracking-[0.1em] text-ink disabled:opacity-50"
            >
              {pending ? "Rebuilding…" : "Rebuild with this"}
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <button
            type="button"
            onClick={onCommit}
            disabled={pending}
            className="w-full rounded-full bg-sage px-5 py-3.5 font-sans text-[14px] font-bold uppercase tracking-[0.1em] text-ink disabled:opacity-60"
          >
            {pending ? "Committing…" : "Start this week"}
          </button>
          <button
            type="button"
            onClick={() => setAsking(true)}
            disabled={pending}
            className="w-full rounded-full border border-dashed border-line px-5 py-3 font-sans text-[13px] font-semibold text-muted disabled:opacity-50"
          >
            Change something first
          </button>
          <button
            type="button"
            onClick={() => onRegenerate()}
            disabled={pending}
            className="w-full py-1 font-sans text-[12px] font-semibold uppercase tracking-[0.08em] text-steel disabled:opacity-50"
          >
            Discard and rebuild
          </button>
          <p className="text-center text-[11.5px] leading-relaxed text-steel">
            Swap or add anything before you start. Once the week is live, changes happen in
            the session itself.
          </p>
        </div>
      )}

      {editError && (
        <div role="alert" className="rounded-[12px] border border-alert/40 bg-alert-soft px-4 py-3">
          <p className="text-[13px] leading-relaxed text-alert">{editError}</p>
        </div>
      )}

      {picker && (
        <ExercisePicker
          title={picker.mode === "add" ? "Add to this day" : "Swap this exercise"}
          subtitle={
            picker.mode === "swap"
              ? `Replacing ${picker.exerciseName}`
              : "Weights and reps come from your own history"
          }
          options={options ?? []}
          // On a swap the outgoing lift stays pickable: choosing it back is a no-op that
          // the database function rejects with a readable message.
          excludeIds={
            new Set(
              (options ?? [])
                .filter((o) => {
                  const session = plan.sessions.find((x) => x.date === picker.date);
                  const inSession = session?.exercises.some((e) => e.name === o.name) ?? false;
                  return (
                    inSession &&
                    (picker.mode === "add" || o.name !== picker.exerciseName)
                  );
                })
                .map((o) => o.exerciseId),
            )
          }
          loading={loadingOptions && options === null}
          onPick={pick}
          onCancel={() => setPicker(null)}
        />
      )}
    </div>
  );
}

function Committed({
  status,
  rebuild,
  checkin,
  onCheckIn,
  onRebuild,
}: {
  status: GenerationStatus;
  rebuild: RebuildInfo | null;
  checkin: {
    due: boolean;
    daysAway: number;
    planExhausted: boolean;
    nextSpan: string;
  };
  onCheckIn: () => void;
  onRebuild: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const plan = status.plan!;

  return (
    <div className="flex flex-col gap-4">
      <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-moss">
        Week {status.weekNumber} is live
      </span>
      <h1 className="font-display text-[25px] font-semibold uppercase leading-[1.08] tracking-[-0.025em] text-bone">
        {plan.headline}
      </h1>
      <p className="text-[13px] leading-relaxed text-muted">
        {plan.sessions.filter((x) => !/rest/i.test(x.session_name)).length} sessions, and
        the coach&apos;s note for the week, are on Lift.
      </p>

      {/* Surfaced rather than buried: a plan built before the profile changed is working
          from data the user has already corrected, and they have no way to know that. */}
      {rebuild?.profileChangedSince && rebuild.canRebuild && (
        <div className="flex flex-col gap-2.5 rounded-[12px] border border-clay/45 bg-clay/12 px-4 py-3">
          <p className="text-[12px] font-bold uppercase tracking-[0.04em] text-clay">
            Your profile changed after this was built
          </p>
          <p className="text-[12.5px] leading-relaxed text-muted">
            This week was planned from older information. Nothing has been logged against
            it yet, so rebuilding costs nothing.
          </p>
          {confirming ? (
            <div className="flex gap-2.5">
              <button
                type="button"
                onClick={() => setConfirming(false)}
                className="rounded-full border border-line px-4 py-2.5 font-sans text-[12px] font-semibold uppercase tracking-[0.08em] text-muted"
              >
                Keep it
              </button>
              <button
                type="button"
                onClick={onRebuild}
                className="flex-1 rounded-full bg-clay px-4 py-2.5 font-sans text-[13px] font-bold uppercase tracking-[0.08em] text-ink"
              >
                Rebuild the week
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirming(true)}
              className="self-start rounded-full border border-clay/60 px-4 py-2 font-sans text-[12px] font-bold uppercase tracking-[0.08em] text-clay"
            >
              Rebuild from current profile
            </button>
          )}
        </div>
      )}

      {/*
        No session list and no week note here any more. Both now live on Lift — the note
        collapsed under the hero card, the sessions as the seven-day strip that screen is
        built around. A second copy on this tab was the duplication that made Plan feel
        redundant, and keeping it would mean two places to fix when either changes.

        What stays is everything Lift cannot do: the rebuild affordance below, and the
        check-in flow this screen becomes for the rest of the week.
      */}
      {/*
        The check-in, which this screen did not offer at all.

        `CheckIn` rendered only when there was no plan, so once a week was committed the
        Plan tab had nothing on it but a link back to Lift — while Lift was saying
        "check-in is 1 day overdue" and linking here. That was the whole bug.

        Prominence follows the state rather than being constant: the primary action is the
        check-in once it is due, and seeing the week otherwise. A call to action that
        shouts days early is one you learn to ignore, which is already a stored coaching
        rule about this app.
      */}
      {checkin.due ? (
        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={onCheckIn}
            className="min-h-[52px] w-full rounded-full bg-sage px-5 font-sans text-[14px] font-bold uppercase tracking-[0.1em] text-ink"
          >
            Check in for next week
          </button>
          <p className="text-center text-[12px] leading-snug text-muted">
            {checkin.planExhausted
              ? `This week is over. Next up: ${checkin.nextSpan}.`
              : checkin.daysAway === 0
                ? `Check-in day. Builds ${checkin.nextSpan}.`
                : `${-checkin.daysAway} day${checkin.daysAway === -1 ? "" : "s"} overdue. Builds ${checkin.nextSpan}.`}
          </p>
          <Link
            href="/"
            className="min-h-[44px] w-full rounded-full border border-line px-5 text-center font-sans text-[12px] font-bold uppercase leading-[44px] tracking-[0.08em] text-muted"
          >
            See the week on Lift
          </Link>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <Link
            href="/"
            className="min-h-[52px] w-full rounded-full bg-sage px-5 text-center font-sans text-[14px] font-bold uppercase leading-[52px] tracking-[0.1em] text-ink"
          >
            See the week on Lift
          </Link>
          <button
            type="button"
            onClick={onCheckIn}
            className="min-h-[44px] w-full rounded-full border border-line px-5 font-sans text-[12px] font-bold uppercase tracking-[0.08em] text-muted"
          >
            Check in early for next week
          </button>
          <p className="text-center text-[12px] leading-snug text-steel">
            Check-in is in {checkin.daysAway} day{checkin.daysAway === 1 ? "" : "s"}.
            Checking in early closes this week.
          </p>
        </div>
      )}

      {rebuild && rebuild.loggedSets > 0 && (
        <p className="text-[12px] leading-relaxed text-muted">
          {rebuild.loggedSets} set{rebuild.loggedSets === 1 ? "" : "s"} logged against this
          week, so it can no longer be rebuilt. Mid-week adjustments are coming.
        </p>
      )}
    </div>
  );
}

/**
 * The week note, broken into paragraphs.
 *
 * The model writes it as one long block. At body size that is a wall, and it carries the
 * reasoning that makes the plan feel considered — the part most worth reading is the part
 * most likely to be skipped in that form.
 */
function WeekNote({ text }: { text: string }) {
  const paragraphs = splitIntoParagraphs(text);
  return (
    <div className="flex flex-col gap-2.5 rounded-[14px] border border-line-2 bg-card-2 px-4 py-3.5">
      {paragraphs.map((para, i) => (
        <p key={i} className="text-[13px] leading-[1.6] text-bone">
          {para}
        </p>
      ))}
    </div>
  );
}

/** Groups sentences into paragraphs of two to three, preserving any breaks already there. */
function splitIntoParagraphs(text: string): string[] {
  const existing = text.split(/\n\s*\n/).map((s) => s.trim()).filter(Boolean);
  if (existing.length > 1) return existing;

  const sentences = text.match(/[^.!?]+[.!?]+(\s|$)/g) ?? [text];
  const out: string[] = [];
  for (let i = 0; i < sentences.length; i += 3) {
    out.push(sentences.slice(i, i + 3).join("").trim());
  }
  return out.filter(Boolean);
}

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Maps a raw_plan session into the shared card's shape. */
function toSummary(s: any): SessionSummary {
  return {
    dow: s.dow,
    date: s.date,
    sessionName: s.session_name,
    timeBudgetMin: s.time_budget_min,
    warmupMin: s.warmup_min ?? null,
    warmupNote: s.warmup_note ?? null,
    headline: s.headline ?? null,
    exercises: (s.exercises ?? []).map((e: any) => ({
      name: e.name,
      sets: e.sets,
      targetReps: e.target_reps,
      targetWeight: e.target_weight === null ? null : Number(e.target_weight),
      restSec: e.rest_sec ?? 60,
      supersetGroup: e.superset_group ?? null,
      tag: e.tag ?? null,
      coachingNote: e.coaching_note ?? "",
    })),
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */
