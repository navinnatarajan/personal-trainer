/**
 * The shape of what the coach knows.
 *
 * The Claude API is stateless: it remembers nothing between calls. Everything that makes
 * the coach feel like it knows the user is assembled here, per call. This file is
 * therefore the contract for "knowing someone" — if a fact isn't in these types, the
 * coach cannot act on it, no matter what is in the database.
 *
 * Two principles run through it:
 *
 *  1. Derived over raw. 155 set rows bury the signal; "Lat Pulldown stuck at 120 for
 *     three weeks" is one line and is the whole insight.
 *  2. Everything carries a date. A constraint raised a month ago and never repeated is
 *     weaker evidence than one raised this week, and the model can only weigh that if it
 *     is told when things were said.
 */

import type { ExerciseSession, ProgressionState } from "../types";
import type { Tone } from "./tone";

// ---------------------------------------------------------------------------
// Layers that are asked
// ---------------------------------------------------------------------------

/** Set once, never changes. */
export interface IdentityFacts {
  sex: "male" | "female" | "prefer_not_to_say" | null;
  heightIn: number | null;
  /** Birth year rather than age, so it cannot go stale. */
  birthYear: number | null;
}

/**
 * What the gym has. A hard gate: anything not available is never programmed, however
 * well it would fit. A plan containing a lift you cannot load is worse than a slightly
 * worse plan.
 */
export interface EnvironmentFacts {
  gymType: "full" | "limited" | "home_basics" | null;
  equipment: string[];
  gymName: string | null;
}

/**
 * Durable preferences. Distinct from environment: these bias selection rather than
 * gating it. "Mostly machines" should tilt the choice, not delete every free-weight lift.
 */
export interface PreferenceFacts {
  stylePreference: "machines" | "mix" | "free_weights" | null;
  /** Exercise names the user has ruled out. Their history is kept; they are not programmed. */
  excluded: string[];
  /**
   * Non-negotiable lifts. Stronger than a preference: these must appear at least twice a
   * week. Lateral Raise is the motivating case — most-trained lift in the library, and the
   * highest-leverage movement for a v-taper, yet the first generated plan gave it one slot.
   */
  anchors: string[];
  favourites: string[];
  /** Equipment gaps, standing injuries, anything true until changed. */
  durableConstraints: string | null;
  /** The voice the coaching notes are written in. */
  tone: Tone;
}

/**
 * Goals in priority order. Order is load-bearing: losing fat and building muscle pull
 * against each other, and a flat list gives the model no way to arbitrate, so it splits
 * the difference and serves neither.
 */
export interface GoalFacts {
  ordered: string[];
  lifecycleStage: string;
  trainingLevel: string;
  /**
   * How the week is divided. Shapes which sessions exist before exercise selection
   * happens. 'coach_decides' leaves it to goals, available days and history.
   */
  splitPreference: "push_pull_legs" | "upper_lower" | "full_body" | "coach_decides";
}

/**
 * Sport and cardio outside the gym.
 *
 * Load the coach would otherwise be blind to. A hard Tuesday game means Tuesday legs
 * competes with it and Wednesday legs lands on sore ones; somebody already running three
 * times a week does not need conditioning added on top. Without this, every non-gym day
 * looks like full recovery.
 */
export interface ActivityFact {
  name: string;
  /** ISO weekdays. Empty means irregular — still worth knowing it happens. */
  dows: number[];
  intensity: "light" | "moderate" | "hard";
}

/** What the user says they can do. Compare against ObservedBehaviour, which is the truth. */
export interface StatedAvailability {
  /**
   * Sessions the user intends to train per week, which drives the split recommendation.
   *
   * Null when never asked. Distinct from the day list below, which is availability and only
   * an upper bound — seven free evenings and four intended sessions is the normal case.
   */
  sessionsPerWeek: number | null;
  /**
   * True when these days came from this week's check-in rather than the standing
   * preference.
   *
   * Rendered into the prompt, because the two mean different things: a one-off travel week
   * is not a change of habit, and a coach told "two days" without that distinction would
   * reasonably conclude the user had scaled back and reprogramme around it.
   */
  availabilityOverridden: boolean;
  /**
   * What else is happening this week, per weekday — PT, a sport, cardio.
   *
   * Carried separately from `days` because it is not availability. A PT Tuesday with no
   * gym session is load the coach must program around, and filtering it through the
   * training-day list is exactly how it used to disappear: the only way to state it was
   * free text, and free text is lost the moment anything overwrites the note.
   */
  plannedActivities: Array<{
    dow: number;
    kind: "pt" | "sport" | "cardio" | "walk" | "other";
    name: string;
    minutes: number | null;
  }>;
  days: Array<{ dow: number; durationMin: number | null }>;
  checkinDow: number;
}

// ---------------------------------------------------------------------------
// Layers that are measured or derived — never asked
// ---------------------------------------------------------------------------

/** One logged occurrence of something physical outside the gym. */
export interface LoggedActivity {
  date: string;
  kind: "sport" | "cardio" | "pt" | "walk" | "other";
  name: string;
  minutes: number | null;
}

export interface MeasuredState {
  weightLbs: number | null;
  /** Daily weight is water and salt; the average is the number worth reading. */
  weightTrend7d: number | null;
  weightChange30d: number | null;
  waistIn: number | null;
  /** Waist / height. Under 0.5 is the common lean threshold, and unlike BMI it does not
   *  punish height or muscle. */
  waistToHeight: number | null;
  asOf: string | null;
}

/**
 * What the logs say, as opposed to what the user said.
 *
 * This is the layer that separates a coach from a template. Stated and observed
 * behaviour always diverge — someone who says "four days a week" may be training 2.2 —
 * and an assistant that trusts the stated version is agreeing with a self-image rather
 * than responding to a life.
 */
export interface ObservedBehaviour {
  sessionsPerWeek: number;
  /** Planned vs completed over the window, per weekday. Exposes the wrong training day. */
  byWeekday: Array<{ dow: number; planned: number; completed: number; missed: number }>;
  /** Planned vs completed per session type. Exposes the systematically skipped session. */
  bySessionType: Array<{ name: string; planned: number; completed: number }>;
  /** Median actual minutes against the budget. Null while nothing has been timed. */
  medianSessionMin: number | null;
  budgetedSessionMin: number | null;
  daysSinceLastSession: number | null;
  totalSessions: number;
}

// ---------------------------------------------------------------------------
// Episodic — written by the system, about the system
// ---------------------------------------------------------------------------

/**
 * An instruction the coach gave that the logs show was not met.
 *
 * The highest-value line in the whole context. A coach that cannot see its own unmet
 * instruction writes it a third time, and that third repetition is the exact moment a
 * user concludes the thing is not listening.
 */
export interface UnmetInstruction {
  exercise: string;
  instruction: string;
  weeksOutstanding: number;
  /** What actually happened, e.g. "120 x 12/12/10 in both weeks". */
  outcome: string;
}

/** Something the coach changed that worked, and should therefore be kept. */
export interface StandingAdjustment {
  what: string;
  sinceWeek: number;
  outcome: string;
}

/**
 * Something the user said, with when they said it.
 *
 * Recency is the point. An unrepeated constraint decays — four silent weeks about a
 * shoulder probably means it healed — but decay must never be silent: the check-in asks
 * rather than assuming, which is what the consolidation pass is for.
 */
export interface DatedStatement {
  weekNumber: number;
  weeksAgo: number;
  text: string;
  /** False once a later check-in has superseded or dropped it. */
  stillCurrent: boolean;
}

/**
 * What the system learned about reading this person, as opposed to what is true about
 * them. See lib/coach/rules.ts for the distinction from a durable constraint.
 */
export interface LearnedRule {
  id: string;
  rule: string;
  rationale: string;
  origin: "observed" | "correction" | "stated";
  exerciseName: string | null;
  priority: number;
}

export interface EpisodicMemory {
  unmetInstructions: UnmetInstruction[];
  standingAdjustments: StandingAdjustment[];
  statementsRaised: DatedStatement[];
  /** Verbatim notes from the most recent week only. Four weeks of prose invites the model
   *  to recycle its own phrasing and buries the unmet instruction among dozens of lines. */
  lastWeekNotes: Array<{ session: string; exercise: string | null; note: string }>;
  /**
   * Accumulated rules, highest priority first. The part of the context that grows with
   * use — everything else is a snapshot of now.
   */
  rules: LearnedRule[];
}

// ---------------------------------------------------------------------------
// Assembled
// ---------------------------------------------------------------------------

export interface CoachContext {
  identity: IdentityFacts;
  environment: EnvironmentFacts;
  preferences: PreferenceFacts;
  goals: GoalFacts;
  stated: StatedAvailability;
  activities: ActivityFact[];
  measured: MeasuredState;
  observed: ObservedBehaviour;
  episodic: EpisodicMemory;
  /**
   * Days the user deliberately skipped, most recent first.
   *
   * The distinction this carries is the reason it exists: a skip is a decision to respect,
   * a repeatedly missed day is a day to stop scheduling. Both look identical as an absence,
   * and treating the first as the second is how a coach starts arguing with its user.
   */
  skippedDays: Array<{ date: string; name: string; reason: string | null }>;
  /**
   * Activity logged outside the gym, most recent first.
   *
   * The reason this exists: the stored correction rule "never schedule leg press the day
   * after PT" has never been able to fire, because `user_activities` holds a recurring
   * schedule that was never filled in and nothing recorded actual PT dates. These are
   * those dates.
   */
  loggedActivity: LoggedActivity[];
  /** Computed by lib/progression.ts. Facts, not judgements — the model is told these. */
  progression: ProgressionState[];
  /**
   * One entry per (session, exercise), the same history progression reads.
   *
   * Exposed because the muscle-balance derivation needs it and was silently handed an
   * empty array when it was not on the context — which its own test then passed against,
   * since "Core was never trained" is true of no history at all.
   */
  exerciseSessions: ExerciseSession[];
  /**
   * Exercise id to name. ProgressionState references ids because that is what the logs
   * carry, but a prompt has to say "Cable Row". Kept as a map rather than denormalised
   * onto each state so there is exactly one source for the name.
   */
  exerciseNames: Record<string, string>;
  /** Exercises available to program: in the library, not excluded, equipment present. */
  programmable: Array<{
    /** Needed to join to history, which is keyed by id, not name. */
    id: string;
    name: string;
    muscleGroup: string;
    unit: string;
    incrementLbs: number;
    preference: string;
    /** Drives session ordering: compounds early while fresh, core as a finisher. */
    movementType: "compound" | "accessory" | "core";
    hasHistory: boolean;
  }>;
  /** How many weeks of behaviour the observed and episodic layers cover. */
  windowWeeks: number;
  generatedAt: string;
}

// ---------------------------------------------------------------------------
// Consolidation — the write-back half
// ---------------------------------------------------------------------------

/**
 * A proposed change to the stored profile, extracted from what the user has said.
 *
 * Never applied silently. The failure mode this guards against is an offhand remark
 * permanently rewriting a goal; the second failure mode is a silent correct update,
 * which earns no trust because the user never sees it happen. So: propose, show, confirm.
 */
export interface ProfileProposal {
  field:
    | "excluded_exercise"
    | "favourite_exercise"
    | "durable_constraints"
    | "equipment"
    | "goals"
    | "day_preference"
    | "style_preference";
  /** Human-readable summary of the change, shown to the user for confirmation. */
  summary: string;
  /** The value to write if confirmed. Shape depends on `field`. */
  value: unknown;
  /** Why this is being proposed — quoted evidence, not inference. */
  evidence: string;
  /** How many separate occasions support it. One mention is weak; three is a pattern. */
  occurrences: number;
}
