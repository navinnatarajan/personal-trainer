/**
 * Strength and coverage per muscle group.
 *
 * The point is not the dashboard panel. It is that a plan can be good lift by lift and
 * still build a lopsided physique — strong back, untrained core — and nothing in the app
 * could see that. Counting the library by group showed Shoulders at 58 logged sets and
 * Core at zero, with Core having been prescribed and never performed. That was invisible
 * until it was grouped.
 *
 * So this is deliberately shared: `findNeglectedMuscleGroups` renders into the coach
 * prompt the same way `findNeglectedSessions` already does, which means the imbalance the
 * dashboard shows is also a fact the next plan has to answer. One derivation, two readers.
 */
import { daysBetween } from "./derive";
import type { ExerciseSession, ProgressionState } from "../types";

export interface GroupExercise {
  id: string;
  name: string;
  muscleGroup: string;
  /** "anchor" marks the starred lift that represents the group. */
  preference: string;
}

export interface StarredLift {
  name: string;
  /** What progression would prescribe next. Null for a lift with no usable history. */
  workingWeight: number | null;
  action: string;
  /** When the working weight last changed, null if it never has. */
  lastMoved: string | null;
  /**
   * Top weight of the first session ever logged for this lift, and when.
   *
   * The baseline the whole screen is for: "140" means nothing on its own, "100 to 140"
   * is the progress. Deliberately the first *recorded* session rather than a first
   * working set or a cleaned-up starting point — it is the honest floor of the record,
   * and for imported history it is the first row of the spreadsheet.
   *
   * Null when there is no history at all. Both are null together.
   */
  startWeight: number | null;
  startDate: string | null;
  /**
   * Pounds added since that first session, null when there is nothing to compare.
   *
   * Can legitimately be zero (trained, never moved) or negative (came back lighter after
   * a layoff, which is true and should not be hidden).
   */
  gainLbs: number | null;
  /** How many sessions the lift has, so a one-session "baseline" can be labelled as such. */
  sessions: number;
  /**
   * Heaviest top set ever performed, and the latest one.
   *
   * `peakWeight` exists because a bare start-to-now delta lies by omission after a layoff.
   * Measured on real history: Lat Pulldown reads 145 to 140, a loss of 5 — while the
   * series is 145, 150, 150, 155, 120 (injury), 140, 140, 140. "Down 5 since August" and
   * "rebuilt from 120 to 140 in three weeks, 15 off your best" are the same data, and only
   * one of them is true to what happened.
   */
  peakWeight: number | null;
  latestWeight: number | null;
  /**
   * Top set per session, oldest first. Drawn as a sparkline.
   *
   * The dip is the point: a chart shows a comeback where a single delta shows a failure.
   */
  series: Array<{ date: string; weight: number }>;
}

export interface MuscleGroupSummary {
  group: string;
  setsInWindow: number;
  /** Null means never trained at all — not "not recently". */
  daysSinceTrained: number | null;
  neverTrained: boolean;
  starred: StarredLift | null;
  /**
   * Every lift in this group that has been performed, the representative one first.
   *
   * `starred` is the one the summary line shows; this is the set the user can switch
   * between. Chest defaults to Incline Bench but Flat Bench is the more interesting number
   * some weeks, and the app had no way to show it — a group's progress was whatever single
   * lift the derivation happened to pick.
   */
  lifts: StarredLift[];
  /** Lifts in this group that have earned an increase. */
  earned: string[];
  /** Lifts held at the same weight across three or more sessions. */
  stalled: string[];
}

const TOP = (s: ExerciseSession) => Math.max(...s.sets.map((x) => x.weightLbs));
const ISO = (d: Date) => d.toISOString().slice(0, 10);

/**
 * One summary per muscle group present in the library.
 *
 * Groups with no history are included rather than filtered out. A missing row reads as
 * "no data"; a row saying "never trained" is the finding.
 */
export function summariseMuscleGroups(input: {
  exercises: ReadonlyArray<GroupExercise>;
  history: ReadonlyArray<ExerciseSession>;
  progression: ReadonlyArray<ProgressionState>;
  today: string;
  windowWeeks: number;
}): MuscleGroupSummary[] {
  const { exercises, history, progression, today, windowWeeks } = input;
  const cutoff = windowWeeks * 7;
  const progById = new Map(progression.map((p) => [p.exerciseId, p]));

  const groups = [...new Set(exercises.map((e) => e.muscleGroup))].sort();

  return groups.map((group) => {
    const inGroup = exercises.filter((e) => e.muscleGroup === group);
    const ids = new Set(inGroup.map((e) => e.id));
    const sessions = history.filter((s) => ids.has(s.exerciseId) && s.sets.length > 0);

    const inWindow = sessions.filter((s) => daysBetween(ISO(s.date), today) <= cutoff);
    const setsInWindow = inWindow.reduce((a, s) => a + s.sets.length, 0);

    const lastDate = sessions
      .map((s) => ISO(s.date))
      .sort()
      .at(-1);

    /*
     * The lift that represents this group on the dashboard.
     *
     * Prefers an anchor, then falls back to whichever lift in the group has been trained
     * most. The fallback matters: `preference = 'anchor'` is a *planner constraint* meaning
     * "must appear at least twice a week", designed for one or two lifts. Marking one per
     * muscle group to give the dashboard something to show turned six anchors into twelve
     * required appearances out of about sixteen exercise slots, and the validator duly
     * reported four of them as unmet every week.
     *
     * Two different ideas wearing one flag. The display wants a representative lift, which
     * the logs already answer better than a manual mark does, and it self-maintains as his
     * training changes. Core still has none, because nothing in it has ever been logged,
     * which is exactly what the panel needs to say.
     */
    const anchor =
      inGroup.find((e) => e.preference === "anchor") ??
      inGroup
        .map((e) => ({
          e,
          sets: sessions
            .filter((s) => s.exerciseId === e.id)
            .reduce((a, s) => a + s.sets.length, 0),
        }))
        .filter((x) => x.sets > 0)
        .sort((a, b) => b.sets - a.sets)[0]?.e ??
      null;

    // Only lifts actually trained inside the window.
    //
    // progression reports add_weight for any lift whose last session cleared its range,
    // however long ago that was — so an unfiltered list named every lift last touched in
    // September and the real output read "getting stronger: yes, on 14 lifts". True of the
    // computation and useless as a statement. An earned increase is only news if the work
    // that earned it is recent.
    const trainedInWindow = new Set(inWindow.map((x) => x.exerciseId));
    const earned = inGroup
      .filter((e) => trainedInWindow.has(e.id) && progById.get(e.id)?.action === "add_weight")
      .map((e) => e.name);

    return {
      group,
      setsInWindow,
      daysSinceTrained: lastDate ? daysBetween(lastDate, today) : null,
      neverTrained: sessions.length === 0,
      starred: anchor ? starredLift(anchor, sessions, progById.get(anchor.id)) : null,
      lifts: inGroup
        // Only lifts with history: a picker offering a name with no line behind it is a
        // dead option, and "find it" already covers the never-performed case on the row.
        .filter((e) => sessions.some((x) => x.exerciseId === e.id))
        .map((e) => ({
          exercise: e,
          sets: sessions
            .filter((x) => x.exerciseId === e.id)
            .reduce((a, x) => a + x.sets.length, 0),
        }))
        .sort(
          (a, b) =>
            // The representative first, then by how much work is behind it — the order a
            // person would expect the options in.
            Number(b.exercise.id === anchor?.id) - Number(a.exercise.id === anchor?.id) ||
            b.sets - a.sets ||
            a.exercise.name.localeCompare(b.exercise.name),
        )
        .map((x) => starredLift(x.exercise, sessions, progById.get(x.exercise.id))),
      earned,
      stalled: inGroup
        .filter((e) => isStalled(e.id, sessions, progById.get(e.id)))
        .map((e) => e.name),
    };
  });
}

function starredLift(
  anchor: GroupExercise,
  sessions: ReadonlyArray<ExerciseSession>,
  prog: ProgressionState | undefined,
): StarredLift {
  const mine = sessions
    .filter((s) => s.exerciseId === anchor.id)
    .slice()
    .sort((a, b) => a.date.getTime() - b.date.getTime());

  // When the weight last changed, walking backwards. Null when it never has, which is a
  // different statement from "it moved a long time ago" and reads differently on the page.
  let lastMoved: string | null = null;
  for (let i = mine.length - 1; i > 0; i--) {
    if (TOP(mine[i]) !== TOP(mine[i - 1])) {
      lastMoved = ISO(mine[i].date);
      break;
    }
  }

  const first = mine[0] ?? null;
  const startWeight = first ? TOP(first) : null;

  // Measured against the latest *performed* top weight, not the next prescription: a
  // prescribed 145 has not been lifted yet, and counting it as progress would credit work
  // that has not happened. Falls back to the prescription only when there is no history
  // to read, where the two are the same thing.
  const latestPerformed = mine.length ? TOP(mine[mine.length - 1]) : null;

  const workingWeight =
    prog && prog.action !== "establish_baseline" && prog.nextWeight > 0
      ? prog.nextWeight
      : null;

  const series = mine.map((s) => ({ date: ISO(s.date), weight: TOP(s) }));

  return {
    name: anchor.name,
    workingWeight,
    action: prog?.action ?? "establish_baseline",
    lastMoved,
    startWeight,
    startDate: first ? ISO(first.date) : null,
    gainLbs:
      startWeight !== null && latestPerformed !== null ? latestPerformed - startWeight : null,
    sessions: mine.length,
    peakWeight: series.length ? Math.max(...series.map((x) => x.weight)) : null,
    latestWeight: latestPerformed,
    series,
  };
}

/**
 * Held at the same top weight for three or more consecutive sessions, with no increase
 * earned yet.
 *
 * Three rather than two: two sessions at one weight is how double progression is supposed
 * to look while reps are being added, and flagging that would flag the method working.
 *
 * The earned-increase exclusion came from real data. Lateral Raise sat at 20 lb for six
 * sessions from 1 September and then hit 12 on every set on 22 November, earning 22.5.
 * Both "stalled for three months" and "earned a jump" were true, and showing them side by
 * side read as a contradiction. A stall the user can do something about is one that has
 * not broken; the long history is still visible through `lastMoved`, which says 25 August
 * and tells the rest of the story without the two labels fighting.
 */
function isStalled(
  exerciseId: string,
  sessions: ReadonlyArray<ExerciseSession>,
  prog: ProgressionState | undefined,
): boolean {
  if (prog?.action === "add_weight") return false;
  const mine = sessions
    .filter((s) => s.exerciseId === exerciseId)
    .slice()
    .sort((a, b) => b.date.getTime() - a.date.getTime());
  if (mine.length < 3) return false;
  const w = TOP(mine[0]);
  return TOP(mine[1]) === w && TOP(mine[2]) === w;
}

/**
 * Lines for the coach prompt about groups being under-served.
 *
 * Same shape and same purpose as `findNeglectedSessions`: a short statement of fact the
 * model has to program around, not a judgement. `prescribedCounts` lets the strongest case
 * be stated — a group that keeps being planned and never performed is a different problem
 * from one that is simply not in the plan, and the fix for each is the opposite.
 */
export function findNeglectedMuscleGroups(
  summaries: ReadonlyArray<MuscleGroupSummary>,
  prescribedCounts: Record<string, number> = {},
  windowWeeks = 4,
): string[] {
  const out: string[] = [];
  for (const s of summaries) {
    const prescribed = prescribedCounts[s.group] ?? 0;

    if (s.neverTrained) {
      out.push(
        prescribed > 0
          ? `${s.group} has never been logged, despite being prescribed ${prescribed} time${
              prescribed === 1 ? "" : "s"
            }. Programming it again as-is will not change that — make it shorter, or put it before the work that is getting done.`
          : `${s.group} has never been logged and is not being programmed. Decide whether it belongs in the plan at all.`,
      );
      continue;
    }

    if (s.setsInWindow === 0) {
      out.push(
        `${s.group} has had no sets in the last ${windowWeeks} weeks` +
          (s.daysSinceTrained !== null ? ` (${s.daysSinceTrained} days since the last one).` : "."),
      );
      continue;
    }

    // Trained, but thinly. The comparison is against the group that is doing best, because
    // an absolute set count means nothing without knowing what a normal week looks like.
    const busiest = Math.max(...summaries.map((x) => x.setsInWindow));
    if (busiest > 0 && s.setsInWindow > 0 && s.setsInWindow <= Math.floor(busiest / 3)) {
      out.push(
        `${s.group} is thin: ${s.setsInWindow} sets in ${windowWeeks} weeks against ${busiest} for the best-served group.`,
      );
    }
  }
  return out;
}
