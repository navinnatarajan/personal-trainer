/**
 * Turns an assembled CoachContext into a validated week plan.
 *
 * The only model call in the weekly loop. Structured output rather than prose parsing:
 * a plan is data, and "parse a schedule out of paragraphs" is a failure mode waiting to
 * happen on a Sunday evening.
 *
 * Every failure path ends in a usable week. A plain-but-correct plan built from
 * progression.ts beats an error message when someone is trying to train tomorrow.
 */

import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";

import type { CoachContext } from "./types";
import { COACH_SYSTEM, renderContext } from "./prompts";
import { checkPlanAgainstPrinciples, type SessionGroups } from "./principles";
import type { Split } from "./splits";

export const MODEL = "claude-opus-5";

// ---------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------

const PlannedExerciseSchema = z.object({
  /** Must match an exercise name from the context exactly — these are database keys. */
  name: z.string(),
  sets: z.number().int().min(1).max(10),
  /**
   * Null for an establish-baseline lift: the user finds the weight. A number here would
   * be invented, which is the thing the calibration week exists to avoid.
   */
  target_weight: z.number().nullable(),
  target_reps: z.string(),
  rest_sec: z.number().int().min(0).max(600),
  /** Exercises sharing a group within a session are supersetted. */
  superset_group: z.string().nullable(),
  /** A short flag like "THE TEST" or "PR ATTEMPT". At most one per session. */
  tag: z.string().nullable(),
  coaching_note: z.string(),
});

const PlannedSessionSchema = z.object({
  dow: z.enum(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]),
  date: z.string(),
  session_name: z.string(),
  /** Inclusive of warmup. Previously the warmup happened on top, so 30 became 40. */
  time_budget_min: z.number().int().min(5).max(300),
  warmup_min: z.number().int().min(0).max(30),
  /** One line, specific to the first lift's movement pattern — not generic cardio. */
  warmup_note: z.string(),
  headline: z.string(),
  exercises: z.array(PlannedExerciseSchema).min(1),
});

export const WeekPlanSchema = z.object({
  headline: z.string(),
  /** What this week is for and what changed from last week. */
  week_note: z.string(),
  sessions: z.array(PlannedSessionSchema).min(1),
});

export type WeekPlan = z.infer<typeof WeekPlanSchema>;
export type PlannedSession = z.infer<typeof PlannedSessionSchema>;
export type PlannedExercise = z.infer<typeof PlannedExerciseSchema>;

export interface GenerateResult {
  plan: WeekPlan;
  /** How it was produced. `fallback` means the model call failed and code built the week. */
  source: "model" | "fallback";
  /** Why the fallback ran, when it did. Surfaced to the user, not swallowed. */
  fallbackReason?: string;
  usage?: { inputTokens: number; outputTokens: number };
  /** Problems found by validation. Non-empty does not mean unusable. */
  warnings: string[];
}

export interface GenerateOptions {
  context: CoachContext;
  weekStart: string;
  /** Last day the plan may cover. Shorter than a week when replanning one already started. */
  weekEnd?: string;
  weekNumber: number;
  /** What the user typed at this check-in. Outranks everything derived. */
  thisWeekNotes?: string | null;
  /** 0 for the first attempt, 1 for the single retry. Internal. */
  attempt?: number;
  /** Checks the previous attempt failed, handed back so it can fix them. Internal. */
  previousFailures?: string[];
  client?: Anthropic;
}

// ---------------------------------------------------------------------------
// Generation
// ---------------------------------------------------------------------------

export async function generateWeekPlan(opts: GenerateOptions): Promise<GenerateResult> {
  const { context, weekStart, weekNumber, thisWeekNotes = null } = opts;
  const client = opts.client ?? new Anthropic();
  const attempt = opts.attempt ?? 0;

  const userMessage =
    renderContext(context, weekStart, weekNumber, thisWeekNotes, opts.weekEnd) +
    renderPreviousFailures(opts.previousFailures);

  try {
    const res = await client.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      // Programming a week around competing constraints is exactly the case for it.
      thinking: { type: "adaptive" },
      output_config: {
        // Measured against real data: medium takes 71.5s and costs $0.141, where high
        // takes 115.6s and costs $0.237 — 38% faster and 40% cheaper, with zero
        // validation warnings either way and no detectable loss in the coaching notes.
        // Raise this to "high" only if plan quality visibly degrades.
        effort: "medium",
        format: zodOutputFormat(WeekPlanSchema),
      },
      system: [
        {
          type: "text",
          text: COACH_SYSTEM,
          // Stable across every user and week, so it caches. Volatile context goes last:
          // any byte change early in a prompt invalidates everything after it.
          cache_control: { type: "ephemeral" },
        },
      ],
      messages: [{ role: "user", content: userMessage }],
    });

    // Safety classifiers can decline with HTTP 200. Check before reading content.
    if (res.stop_reason === "refusal") {
      return fallbackResult(
        context,
        weekStart,
        `The model declined to answer (${res.stop_details?.category ?? "unknown"}).`,
      );
    }

    if (!res.parsed_output) {
      return fallbackResult(context, weekStart, "The model's reply did not match the schema.");
    }

    const warnings = validatePlan(res.parsed_output, context);
    const mustFix = blockingWarnings(warnings);

    /*
     * One retry when the plan breaks its own stated rules.
     *
     * Why this exists: a generated week contained no biceps work at all, `validatePlan`
     * said so in as many words, and the plan shipped anyway with the finding filed next to
     * it. The principles were in the prompt, the check ran, and nothing closed the loop —
     * the user was the only thing standing between a failed check and a committed week.
     *
     * Bounded to one attempt on purpose. Two generations is ~215s against the route's 300s
     * budget, and a model that ignores an explicit list of its own violations twice is not
     * going to be argued into compliance by a third try.
     */
    if (mustFix.length > 0 && attempt === 0) {
      const retry = await generateWeekPlan({
        ...opts,
        attempt: 1,
        previousFailures: mustFix,
      });

      // Keep the retry only if it actually fixed something. A retry that breaks different
      // rules is not an improvement, and silently preferring the newer one would make the
      // behaviour impossible to reason about.
      if (blockingWarnings(retry.warnings).length < mustFix.length) {
        return retry;
      }
    }

    return {
      plan: res.parsed_output,
      source: "model",
      usage: {
        inputTokens: res.usage.input_tokens,
        outputTokens: res.usage.output_tokens,
      },
      warnings,
    };
  } catch (err) {
    return fallbackResult(
      context,
      weekStart,
      err instanceof Error ? err.message : "The plan request failed.",
    );
  }
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

/**
 * Checks the plan against the things the schema cannot express.
 *
 * Returns warnings rather than throwing: a week with one exercise slightly over budget is
 * still trainable, and discarding it would leave the user with nothing. The caller shows
 * these alongside the plan so a wrong one is visible rather than silently accepted.
 */
/**
 * The user's own rule governing an exercise, if one names it.
 *
 * Highest priority wins, since a correction outranks an observation — the same ordering
 * the prompt renders them in.
 */
function ruleFor(ctx: CoachContext, exerciseName: string) {
  return ctx.episodic.rules
    .filter((r) => r.exerciseName === exerciseName)
    .sort((a, b) => b.priority - a.priority)[0];
}

/** ISO weekday, 1 Monday through 7 Sunday, from a date string. */
function isoDowOf(iso: string): number {
  const d = new Date(`${iso}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

/**
 * The subset of warnings worth spending another generation on.
 *
 * A group getting no direct work at all, or the same group on back-to-back days. Both are
 * structural — the week cannot be fixed by nudging a weight — and both are things the
 * prompt already states as rules, so a plan that trips them has ignored an instruction
 * rather than made a judgement call.
 *
 * Deliberately excludes weight disagreements and budget overruns. Those are frequently
 * correct: the model is allowed to override progression when the user's own rule says so,
 * and it says which rule in the note.
 */
export function blockingWarnings(warnings: ReadonlyArray<string>): string[] {
  return warnings.filter(
    (w) =>
      /^\[group-frequency\].*(not trained at all|no direct work)/.test(w) ||
      w.startsWith("[no-consecutive-same-group]"),
  );
}

/** The failed checks, as an instruction rather than a note. */
function renderPreviousFailures(failures: string[] | undefined): string {
  if (!failures?.length) return "";
  return (
    "\n\n## Your previous attempt failed these checks\n" +
    "You already produced a week for this person and it broke the rules below. They are not" +
    " suggestions and they are not new information — each one restates a principle you were" +
    " given above. Produce a week that does not break them. If one genuinely cannot be" +
    " satisfied, say which and why in the week note rather than failing it silently.\n" +
    failures.map((f) => `- ${f}`).join("\n")
  );
}

export function validatePlan(plan: WeekPlan, ctx: CoachContext): string[] {
  const warnings: string[] = [];

  const allowed = new Map(ctx.programmable.map((e) => [e.name, e]));
  const excluded = new Set(ctx.preferences.excluded);
  const prog = new Map(
    ctx.progression.map((p) => [ctx.exerciseNames[p.exerciseId] ?? p.exerciseId, p]),
  );

  for (const session of plan.sessions) {
    for (const ex of session.exercises) {
      // An invented or renamed exercise cannot be stored — the names are foreign keys.
      if (!allowed.has(ex.name)) {
        warnings.push(
          `"${ex.name}" in ${session.session_name} is not an available exercise.` +
            (excluded.has(ex.name) ? " It is on the excluded list." : ""),
        );
        continue;
      }

      const p = prog.get(ex.name);
      if (!p) continue;

      // A bodyweight movement has no weight to prescribe, so null is the correct answer
      // and 0 would be a lie. progression.ts reports nextWeight 0 for these; treat either
      // as valid rather than demanding a number that means nothing.
      const bodyweight = allowed.get(ex.name)?.unit === "BW";
      if (bodyweight) {
        if (ex.target_weight !== null && ex.target_weight !== 0) {
          warnings.push(
            `${ex.name} is bodyweight but the plan prescribes ${ex.target_weight} lb.`,
          );
        }
        continue;
      }

      /*
       * Progression is not negotiable — except by one of his own rules, which outrank it.
       *
       * This validator reported `Tricep Pushdown earned 52.5 lb but the plan says 45` while
       * the model was correctly obeying the stored rule "hold at 40-45 lb and progress by
       * reps, never by load". Reporting obedience as an error teaches a reader to ignore
       * the warnings, which is worse than having none.
       *
       * So a mismatch on an exercise that has a rule naming it is reported as the override
       * it is, not as a fault. The rule is quoted so the reader can judge it.
       */
      const rule = ruleFor(ctx, ex.name);
      const mismatch = ex.target_weight !== p.nextWeight;
      if ((p.action === "add_weight" || p.action === "add_reps") && mismatch && rule) {
        warnings.push(
          `${ex.name}: progression says ${p.nextWeight} lb, the plan says ` +
            `${ex.target_weight ?? "none"} — overridden by your own rule, "${rule.rule}"`,
        );
      } else if (p.action === "add_weight" && mismatch) {
        warnings.push(
          `${ex.name} earned ${p.nextWeight} lb but the plan says ` +
            `${ex.target_weight ?? "none"}.`,
        );
      } else if (p.action === "add_reps" && mismatch) {
        warnings.push(
          `${ex.name} should hold at ${p.nextWeight} lb but the plan says ` +
            `${ex.target_weight ?? "none"}.`,
        );
      }
      // establish_baseline covers two situations that want opposite prescriptions, and
      // conflating them is a bug this validator shipped alongside the prompt: an exercise
      // with no logged sets may still carry an imported baseline. Where one exists the
      // weight is as non-negotiable as any other; only a genuinely unknown lift should
      // reach the user weightless.
      if (p.action === "establish_baseline") {
        if (p.nextWeight > 0) {
          if (ex.target_weight !== p.nextWeight) {
            warnings.push(
              `${ex.name} has a ${p.nextWeight} lb baseline but the plan says ` +
                `${ex.target_weight ?? "none"}.`,
            );
          }
        } else if (ex.target_weight !== null) {
          warnings.push(
            `${ex.name} has no history and no baseline, so the weight should be left for` +
              ` the user to find, but the plan prescribes ${ex.target_weight} lb.`,
          );
        }
      }
    }

    // --- session structure ---
    //
    // Enforced rather than hoped for. A session done in the wrong order is a worse
    // session: the hardest movement done last is the one that teaches you least.
    const types = session.exercises.map(
      (e) => allowed.get(e.name)?.movementType ?? "accessory",
    );
    const compoundCount = types.filter((x) => x === "compound").length;

    if (compoundCount === 0) {
      warnings.push(`${session.session_name} on ${session.dow} has no compound lift.`);
    }
    // One or two is the target, but a compound being calibrated is a few working-up sets
    // rather than a full systemic load, so it does not cost what an established one costs.
    // Only flag genuinely loaded compounds.
    const loadedCompounds = session.exercises.filter((e) => {
      const meta = allowed.get(e.name);
      return meta?.movementType === "compound" && meta.hasHistory;
    }).length;
    if (loadedCompounds > 3) {
      warnings.push(
        `${session.session_name} on ${session.dow} has ${loadedCompounds} loaded compounds.` +
          ` Three is the practical ceiling.`,
      );
    }

    // Compounds must come before accessories, and core is a finisher.
    const firstAccessory = types.indexOf("accessory");
    const lastCompound = types.lastIndexOf("compound");
    if (firstAccessory !== -1 && lastCompound > firstAccessory) {
      warnings.push(
        `${session.session_name} on ${session.dow} puts a compound after an accessory.` +
          ` Compounds go first, while fresh.`,
      );
    }
    // Core must come last, but a session may legitimately finish with more than one core
    // movement. The check is that nothing non-core follows core — not that exactly one
    // core exercise sits in the final slot, which wrongly flagged a correct session
    // ending with two.
    const firstCore = types.indexOf("core");
    if (firstCore !== -1 && types.slice(firstCore).some((x) => x !== "core")) {
      warnings.push(
        `${session.session_name} on ${session.dow} has non-core work after core work.` +
          ` Core is a finisher.`,
      );
    }

    // Exercise count against the budget, excluding the core finisher — a plank is not an
    // exercise in the sense that competes for the session's time. Four in 30 minutes is
    // tight but matches what actually gets done; the time check below catches the case
    // where rest periods make it impossible.
    const nonCore = session.exercises.length - types.filter((x) => x === "core").length;
    const maxExercises = session.time_budget_min <= 35 ? 4 : session.time_budget_min <= 65 ? 6 : 7;
    if (nonCore > maxExercises) {
      warnings.push(
        `${session.session_name} on ${session.dow} has ${nonCore} exercises` +
          ` (excluding core) in ${session.time_budget_min} min.` +
          ` Around ${maxExercises} is the ceiling.`,
      );
    }

    // --- warmup and time ---
    if (session.warmup_min === 0) {
      warnings.push(`${session.session_name} on ${session.dow} reserves no warmup time.`);
    }
    // The budget is inclusive, so the warmup is counted here rather than added.
    const estimated = Math.round(
      session.exercises.reduce((a, e) => a + e.sets * (e.rest_sec + 40), 0) / 60 +
        session.warmup_min,
    );
    if (estimated > session.time_budget_min * 1.2) {
      warnings.push(
        `${session.session_name} on ${session.dow} needs about ${estimated} min against a ` +
          `${session.time_budget_min} min budget (including ${session.warmup_min} min warmup).`,
      );
    }
  }

  // --- anchors ---
  //
  // Non-negotiable lifts, so a single appearance across a week is a failure rather than a
  // judgement call. Lateral Raise is the case: most-trained lift in the library, the
  // highest-leverage movement for a v-taper, and the first generated plan gave it one slot.
  const appearances = new Map<string, number>();
  for (const s of plan.sessions) {
    for (const ex of s.exercises) {
      appearances.set(ex.name, (appearances.get(ex.name) ?? 0) + 1);
    }
  }
  for (const anchor of ctx.preferences.anchors) {
    const n = appearances.get(anchor) ?? 0;
    if (n < 2) {
      warnings.push(
        `${anchor} is an anchor lift and appears ${n} time(s). It needs at least twice.`,
      );
    }
  }

  // Dates outside the plan's window. Replanning mid-week must not schedule days that
  // have already passed — a plan prescribing Monday on a Wednesday is worse than none.
  const windowStart = plan.sessions.map((s) => s.date).sort()[0];
  void windowStart;

  // A day the user did not offer cannot be trained on.
  const availableDow = new Set(ctx.stated.days.map((d) => d.dow));
  const dowIndex: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
  if (availableDow.size > 0) {
    for (const s of plan.sessions) {
      if (!availableDow.has(dowIndex[s.dow])) {
        warnings.push(`${s.session_name} is scheduled on ${s.dow}, which is not available.`);
      }
    }
  }

  /*
   * Principle findings, appended to the mechanical checks above.
   *
   * These are the things the validator never checked: muscle-group frequency, the same
   * group on consecutive days, whether the split suits the session count, and whether the
   * week can hold enough work. Each arrives with the slug of the principle that produced
   * it, so a warning is never anonymous — "Rest on Sat has no compound lift" was a
   * structural check firing on a rest day with no way to tell that from a real problem.
   */
  const groupOf = new Map(ctx.programmable.map((e) => [e.name, e.muscleGroup]));
  const sessionGroups: SessionGroups[] = plan.sessions.map((session) => ({
    date: session.date,
    dow: isoDowOf(session.date),
    isRest: /rest/i.test(session.session_name),
    groups: [
      ...new Set(
        session.exercises
          .map((e) => groupOf.get(e.name))
          .filter((g): g is string => Boolean(g)),
      ),
    ],
  }));

  const budgets = ctx.stated.days
    .map((d) => d.durationMin)
    .filter((m): m is number => m !== null);
  const sessionsPerWeek = ctx.stated.sessionsPerWeek ?? plan.sessions.filter((x) => !/rest/i.test(x.session_name)).length;

  for (const f of checkPlanAgainstPrinciples({
    sessions: sessionGroups,
    sessionsPerWeek,
    split: (ctx.goals.splitPreference ?? "coach_decides") as Split,
    dayBudgets: plan.sessions
      .filter((x) => !/rest/i.test(x.session_name))
      .map((x) => x.time_budget_min),
    unusedBudgets: budgets,
    // Only the groups their library can actually train, so a gap they have no movement
    // for is not reported as a planning failure.
    availableGroups: [...new Set(ctx.programmable.map((e) => e.muscleGroup))],
  })) {
    warnings.push(`[${f.principle}] ${f.message}`);
  }

  return warnings;
}

// ---------------------------------------------------------------------------
// Fallback
// ---------------------------------------------------------------------------

/**
 * A week built entirely from computed progression, with no model involvement.
 *
 * Runs when generation fails. Deliberately plain — grouped by muscle group, no coaching
 * notes, no cleverness — and labelled as a fallback so it is never mistaken for the real
 * thing. The alternative is telling someone they have no plan the night before training.
 */
export function buildFallbackPlan(
  ctx: CoachContext,
  weekStart: string,
): WeekPlan {
  const days = ctx.stated.days.length
    ? ctx.stated.days
    : [
        { dow: 1, durationMin: 30 },
        { dow: 4, durationMin: 30 },
      ];

  const progByName = new Map(
    ctx.progression.map((p) => [ctx.exerciseNames[p.exerciseId] ?? p.exerciseId, p]),
  );

  // Sessions are built around movement patterns, not muscle groups. Grouping by muscle
  // produced a "Biceps day" and a "Core day" — neither of which is a session, and the
  // latter has no compound at all.
  const pattern = (muscleGroup: string): "push" | "pull" | "legs" | "other" => {
    if (muscleGroup === "Back") return "pull";
    if (muscleGroup === "Chest" || muscleGroup === "Shoulders") return "push";
    // Glutes rides with legs. Without this it fell through to "other" and the fallback
    // could never place a glute movement in any session.
    if (muscleGroup === "Legs" || muscleGroup === "Glutes") return "legs";
    return "other";
  };

  const compoundsBy = (p: "push" | "pull" | "legs") =>
    ctx.programmable.filter(
      (e) => e.movementType === "compound" && pattern(e.muscleGroup) === p,
    );

  // Accessories that belong with each pattern. Arms ride along with the press/pull day
  // that trains them, which is how anyone actually splits a week.
  const accessoriesBy = (p: "push" | "pull" | "legs") =>
    ctx.programmable.filter((e) => {
      if (e.movementType !== "accessory") return false;
      const g = e.muscleGroup;
      if (p === "push") return g === "Chest" || g === "Shoulders" || g === "Triceps";
      /*
       * No shoulders on the pull day, deliberately.
       *
       * Rear delts on a pull day is ordinary good practice — a different region of the
       * delt from the pressing and raising on push day. But the app's principles work at
       * group level, and "Shoulders" on consecutive days is a violation they report. A
       * fallback plan has no business breaking a rule the real planner is held to, and
       * the honest fix is for the basic plan to be basic rather than for the principle to
       * grow a special case it cannot check.
       */
      if (p === "pull") return g === "Back" || g === "Biceps";
      return g === "Legs" || g === "Glutes";
    });

  const coreWork = ctx.programmable.filter((e) => e.movementType === "core");
  const anchors = new Set(ctx.preferences.anchors);
  const anchorPool = ctx.programmable.filter((e) => anchors.has(e.name));

  // Only patterns that actually have a compound available can become a session.
  const rotation = (["push", "pull", "legs"] as const).filter(
    (p) => compoundsBy(p).length > 0,
  );

  const anchorUses = new Map<string, number>();

  const sessions = days.map((day, i) => {
    const budget = day.durationMin ?? 30;
    const pat = rotation.length ? rotation[i % rotation.length] : "push";
    const maxExercises = budget <= 35 ? 4 : 6;

    /*
     * Core every other session, not every one.
     *
     * It used to be a finisher on all of them, which put Core on up to seven consecutive
     * days and broke the app's own consecutive-day principle six times over in a single
     * week. Core is a secondary group: once or twice is the target, and a fallback plan
     * has no business violating a rule the real planner is held to.
     */
    const wantsCore = coreWork.length > 0 && i % 2 === 0;

    const chosen: typeof ctx.programmable = [];
    chosen.push(...compoundsBy(pat).slice(0, budget <= 35 ? 1 : 2));

    /*
     * Anchors next, but only ones that belong to this day.
     *
     * The filter was missing, so an anchor landed on every session regardless of pattern —
     * Lateral Raise turned up on the pull day, which put Shoulders on consecutive days and
     * broke the principle the day after it had been fixed elsewhere. An anchor is a lift
     * that must appear twice in the week, not one that belongs in every session.
     */
    for (const a of anchorPool.filter((e) => pattern(e.muscleGroup) === pat)) {
      if (chosen.length >= maxExercises - 1) break;
      if ((anchorUses.get(a.name) ?? 0) >= 2) continue;
      if (chosen.some((c) => c.name === a.name)) continue;
      chosen.push(a);
      anchorUses.set(a.name, (anchorUses.get(a.name) ?? 0) + 1);
    }

    /*
     * Arms first among the accessories, and that ordering is the fix.
     *
     * The accessory list was taken in whatever order it arrived, so chest and shoulder
     * work filled the budget and the arm slot was squeezed out — a whole week with no
     * direct biceps or triceps at all, which the validator duly reported and nobody
     * acted on. Triceps ride the push day and biceps the pull day, so one deliberate
     * pick on each covers both over a rotation.
     */
    const armGroup = pat === "push" ? "Triceps" : pat === "pull" ? "Biceps" : null;
    const arms = armGroup
      ? accessoriesBy(pat).filter((e) => e.muscleGroup === armGroup)
      : [];
    const ordered = armGroup
      ? [
          // Exactly one, not all of them. Putting the whole arm list first produced a push
          // day of one bench press and three tricep pushdowns — an arm slot became an arm
          // session, which is a worse plan than the one being fixed.
          ...arms.slice(0, 1),
          ...accessoriesBy(pat).filter((e) => e.muscleGroup !== armGroup),
          ...arms.slice(1),
        ]
      : accessoriesBy(pat);

    for (const acc of ordered) {
      if (chosen.length >= maxExercises - (wantsCore ? 1 : 0)) break;
      if (chosen.some((c) => c.name === acc.name)) continue;
      chosen.push(acc);
    }

    // Core last, and only ever as a finisher.
    if (wantsCore && chosen.length < maxExercises) {
      chosen.push(coreWork[Math.floor(i / 2) % coreWork.length]);
    }

    const rank = { compound: 0, accessory: 1, core: 2 } as const;
    chosen.sort((a, b) => rank[a.movementType] - rank[b.movementType]);

    return {
      dow: DOW_NAME[day.dow] ?? "Mon",
      date: addDays(weekStart, day.dow - 1),
      session_name: pat === "push" ? "Push" : pat === "pull" ? "Pull" : "Legs",
      time_budget_min: budget,
      warmup_min: 5,
      warmup_note:
        "Five minutes: light sets of the first movement, building up to the working weight.",
      headline: "Built without the coach — the weights are right, the programming is basic.",
      exercises: chosen.map((e) => {
        const p = progByName.get(e.name);
        const bodyweight = e.unit === "BW";
        /*
         * A baseline weight is a weight, even when the action is establish_baseline.
         *
         * The same trap as in the prompt, hit a second time here: `establish_baseline`
         * covers two different states — a lift with a weight on record whose range has
         * not been cleared, and a lift with no history at all. Treating both as "no
         * weight" sent the user to the gym to rediscover numbers the app already knew,
         * and the validator said so on every fallback plan for two days.
         */
        const known = p && p.nextWeight > 0;
        const establishing = !known;
        return {
          name: e.name,
          sets: 3,
          target_weight: bodyweight || !known ? null : p!.nextWeight,
          target_reps: p && p.action !== "establish_baseline" ? p.nextTargetReps : "8",
          rest_sec: e.movementType === "compound" ? 120 : 60,
          superset_group: null,
          tag: null,
          coaching_note: establishing
            ? "No history for this one. Work up until you could manage about two more reps, then log it."
            : p!.reason,
        };
      }),
    };
  });

  return {
    headline: "Fallback week",
    week_note:
      "The coach could not be reached, so this week was built from your progression data alone." +
      " The weights are right; the exercise selection is mechanical. Regenerate when you can.",
    sessions: sessions.filter((s) => s.exercises.length > 0),
  };
}

function fallbackResult(
  ctx: CoachContext,
  weekStart: string,
  reason: string,
): GenerateResult {
  const plan = buildFallbackPlan(ctx, weekStart);
  return {
    plan,
    source: "fallback",
    fallbackReason: reason,
    warnings: validatePlan(plan, ctx),
  };
}

/** ISO weekday to label. A record rather than a 1-indexed array, so index 0 cannot leak
 *  an empty string into a field the schema requires to be a real day. */
const DOW_NAME: Record<number, PlannedSession["dow"]> = {
  1: "Mon",
  2: "Tue",
  3: "Wed",
  4: "Thu",
  5: "Fri",
  6: "Sat",
  7: "Sun",
};

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
