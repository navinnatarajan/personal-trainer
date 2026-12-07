/**
 * Generation in stages, each one a request that finishes well inside a serverless timeout.
 *
 * Why this exists: the project runs on Vercel Hobby, which caps a function at **60
 * seconds**. A single-shot generation is 89–108s measured, so it cannot complete there at
 * all — and the failure mode is a killed function that writes nothing, which is exactly
 * the bug that left a row saying "generating" for twenty-one minutes.
 *
 * Measured on real data, which is what makes this viable rather than hopeful:
 *
 * | stage              | effort | time   | output |
 * |--------------------|--------|--------|--------|
 * | shape of the week  | medium | 13.3s  |  855   |
 * | one session        | low    | 10.2s  |  805   |
 * | one session        | medium | 16.0s  | 1217   |
 *
 * Two things made the session stage fast. The context moved into a **cached** system block
 * — it is byte-identical across every call of one generation, and an earlier version left
 * it in `messages`, uncached, costing 8k input tokens and 38s per session. And the effort
 * dropped to `low`, because by then the judgement is already made: the shape stage decided
 * the split, the days and the muscle groups, so a session call is execution against an
 * explicit brief. The coaching notes it produces are indistinguishable from medium's.
 *
 * The other gain is where validation happens. Group frequency and consecutive-day
 * violations are properties of the **shape**, not of exercise selection — so they are
 * checked after a 13-second call and retried there, instead of after a hundred seconds of
 * work that would have to be thrown away.
 */
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";

import { COACH_SYSTEM, renderContext } from "./prompts";
import { checkPlanAgainstPrinciples, type SessionGroups } from "./principles";
import type { CoachContext } from "./types";
import type { Split } from "./splits";

export const MODEL = "claude-opus-5";

// ---------------------------------------------------------------------------
// Stage 1 — the shape
// ---------------------------------------------------------------------------

const ShapeDaySchema = z.object({
  dow: z.enum(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]),
  date: z.string(),
  session_name: z.string(),
  headline: z.string(),
  is_rest: z.boolean(),
  time_budget_min: z.number().int().min(0).max(300),
  warmup_min: z.number().int().min(0).max(30),
  warmup_note: z.string(),
  /**
   * The muscle groups this day trains, named exactly as the library names them.
   *
   * The brief for the session stage, and the thing the principle checks read — which is
   * why they can run before a single exercise has been chosen.
   */
  muscle_groups: z.array(z.string()),
  exercise_count: z.number().int().min(0).max(10),
});

export const WeekShapeSchema = z.object({
  headline: z.string(),
  days: z.array(ShapeDaySchema).min(1),
});

export type WeekShape = z.infer<typeof WeekShapeSchema>;
export type ShapeDay = z.infer<typeof ShapeDaySchema>;

const SHAPE_TASK = `
## Your task right now

Decide only the SHAPE of this week. For every day you are programming: its name, its
headline, whether it is a rest day, its time budget including warmup, the warmup note, the
muscle groups it trains, and how many exercises it should hold.

Do not choose exercises and do not choose weights. That happens next, one session at a
time, and you will be given this shape back as the brief.

Name muscle groups exactly as the exercise library names them — they are matched literally
against it. A group you name that the library has no movement for cannot be trained.

Rest days are days: include them, with is_rest true, a budget of 0 and no muscle groups. A
week that does not say where the rest day is has not placed one.`;

/** How many exercises a budget holds, used to sanity-check what the model asked for. */
function plausibleCount(minutes: number): { min: number; max: number } {
  if (minutes <= 30) return { min: 3, max: 5 };
  if (minutes <= 45) return { min: 4, max: 6 };
  if (minutes <= 60) return { min: 5, max: 8 };
  return { min: 6, max: 10 };
}

/**
 * Checks the shape before any exercise work is done.
 *
 * Returns the blocking problems only — the ones that mean a rule in the prompt was
 * ignored rather than a judgement made. Everything else is left for the full validation
 * once exercises exist.
 */
export function checkShape(
  shape: WeekShape,
  ctx: CoachContext,
): string[] {
  const problems: string[] = [];
  const available = new Set(ctx.programmable.map((e) => e.muscleGroup));

  const sessions: SessionGroups[] = shape.days.map((d) => ({
    date: d.date,
    dow: isoDowOf(d.date),
    groups: d.muscle_groups,
    isRest: d.is_rest,
  }));

  for (const f of checkPlanAgainstPrinciples({
    sessions,
    sessionsPerWeek: ctx.stated.sessionsPerWeek ?? sessions.filter((s) => !s.isRest).length,
    split: (ctx.goals.splitPreference ?? "coach_decides") as Split,
    dayBudgets: shape.days.filter((d) => !d.is_rest).map((d) => d.time_budget_min),
    unusedBudgets: [],
    availableGroups: [...available],
  })) {
    if (
      /(not trained at all|no direct work)/.test(f.message) ||
      f.principle === "no-consecutive-same-group"
    ) {
      problems.push(`[${f.principle}] ${f.message}`);
    }
  }

  // A named group the library cannot train is a brief the session stage cannot fill, and
  // it would silently come back as a thinner session than the shape promised.
  for (const d of shape.days) {
    for (const g of d.muscle_groups) {
      if (!available.has(g)) {
        problems.push(
          `${d.session_name} on ${d.dow} names "${g}", which has no exercises in the library. Use a group the library has.`,
        );
      }
    }
    if (d.is_rest) continue;
    const { min, max } = plausibleCount(d.time_budget_min);
    if (d.exercise_count < min || d.exercise_count > max) {
      problems.push(
        `${d.session_name} on ${d.dow} asks for ${d.exercise_count} exercises in ${d.time_budget_min} min. Expect ${min}-${max}.`,
      );
    }
  }

  return problems;
}

export interface StageResult<T> {
  value: T;
  inputTokens: number;
  outputTokens: number;
  seconds: number;
}

function blocks(ctx: CoachContext, weekStart: string, weekNumber: number, notes: string | null, weekEnd?: string) {
  const context = renderContext(ctx, weekStart, weekNumber, notes, weekEnd);
  return [
    // Stable across every user and week.
    { type: "text" as const, text: COACH_SYSTEM, cache_control: { type: "ephemeral" as const } },
    // Identical across every stage of one generation, so every call after the first reads
    // it from cache instead of paying for 8k tokens again.
    { type: "text" as const, text: context, cache_control: { type: "ephemeral" as const } },
  ];
}

export async function planWeekShape(opts: {
  context: CoachContext;
  weekStart: string;
  weekEnd?: string;
  weekNumber: number;
  notes: string | null;
  /** Problems with the previous attempt, handed back as an instruction. */
  previousProblems?: string[];
  client?: Anthropic;
}): Promise<StageResult<WeekShape>> {
  const client = opts.client ?? new Anthropic();
  const t = Date.now();

  const retry = opts.previousProblems?.length
    ? "\n\n## Your previous shape broke these rules\n" +
      "Each one restates a principle you were given. Fix them. If one genuinely cannot be\n" +
      "satisfied this week, say which and why in the week note later rather than failing it\n" +
      "silently.\n" +
      opts.previousProblems.map((p) => `- ${p}`).join("\n")
    : "";

  const res = await client.messages.parse({
    model: MODEL,
    max_tokens: 4000,
    thinking: { type: "adaptive" },
    // Medium here and nowhere else: this is the call that makes every real decision about
    // the week — the split, the rest day, what each day is for.
    output_config: { effort: "medium", format: zodOutputFormat(WeekShapeSchema) },
    system: blocks(opts.context, opts.weekStart, opts.weekNumber, opts.notes, opts.weekEnd),
    messages: [{ role: "user", content: SHAPE_TASK + retry }],
  });

  if (!res.parsed_output) throw new Error("The shape did not match the schema.");
  return {
    value: res.parsed_output,
    inputTokens: res.usage.input_tokens,
    outputTokens: res.usage.output_tokens,
    seconds: (Date.now() - t) / 1000,
  };
}

// ---------------------------------------------------------------------------
// Stage 2 — one session at a time
// ---------------------------------------------------------------------------

const SessionExercisesSchema = z.object({
  exercises: z
    .array(
      z.object({
        name: z.string(),
        sets: z.number().int().min(1).max(10),
        target_weight: z.number().nullable(),
        target_reps: z.string(),
        rest_sec: z.number().int().min(0).max(600),
        superset_group: z.string().nullable(),
        tag: z.string().nullable(),
        coaching_note: z.string(),
      }),
    )
    .min(1),
});

export async function planSession(opts: {
  context: CoachContext;
  weekStart: string;
  weekEnd?: string;
  weekNumber: number;
  notes: string | null;
  shape: WeekShape;
  day: ShapeDay;
  /** Sessions already filled in, so it does not repeat a lift or contradict a decision. */
  alreadyPlanned: Array<{ dow: string; names: string[] }>;
  client?: Anthropic;
}): Promise<StageResult<z.infer<typeof SessionExercisesSchema>>> {
  const client = opts.client ?? new Anthropic();
  const t = Date.now();
  const d = opts.day;

  const done = opts.alreadyPlanned.length
    ? "\n\nAlready planned this week, so do not simply repeat them:\n" +
      opts.alreadyPlanned.map((s) => `- ${s.dow}: ${s.names.join(", ")}`).join("\n")
    : "";

  const task =
    `\n\n## Your task right now\n` +
    `Fill in ONE session: **${d.dow} ${d.date} — ${d.session_name}**, ${d.time_budget_min} min` +
    ` including ${d.warmup_min} min warmup, training ${d.muscle_groups.join(", ")},` +
    ` about ${d.exercise_count} exercises.\n\n` +
    `The whole week's shape is already decided and is not yours to change here:\n` +
    opts.shape.days
      .map((x) => `- ${x.dow}: ${x.is_rest ? "rest" : `${x.session_name} (${x.muscle_groups.join(", ")})`}`)
      .join("\n") +
    done +
    `\n\nUse the computed weights exactly as given. Compounds first while fresh, core last.` +
    ` One sentence of coaching note per exercise, carrying the history that justifies the` +
    ` number — that note is the most valuable thing you produce. Name a substitution where` +
    ` the machine might be taken.`;

  const res = await client.messages.parse({
    model: MODEL,
    max_tokens: 4000,
    thinking: { type: "adaptive" },
    // Low because the judgement is spent: the brief above names the day, the groups, the
    // budget and the count. Measured at 10.2s against 16.0s for medium, with notes of the
    // same quality.
    output_config: { effort: "low", format: zodOutputFormat(SessionExercisesSchema) },
    system: blocks(opts.context, opts.weekStart, opts.weekNumber, opts.notes, opts.weekEnd),
    messages: [{ role: "user", content: task }],
  });

  if (!res.parsed_output) throw new Error(`The ${d.dow} session did not match the schema.`);
  return {
    value: res.parsed_output,
    inputTokens: res.usage.input_tokens,
    outputTokens: res.usage.output_tokens,
    seconds: (Date.now() - t) / 1000,
  };
}

// ---------------------------------------------------------------------------
// Stage 3 — the week note
// ---------------------------------------------------------------------------

const WeekNoteSchema = z.object({ week_note: z.string() });

export async function writeWeekNote(opts: {
  context: CoachContext;
  weekStart: string;
  weekEnd?: string;
  weekNumber: number;
  notes: string | null;
  shape: WeekShape;
  sessions: Array<{ dow: string; session_name: string; names: string[] }>;
  /** Validation findings, so the note can answer them rather than ignore them. */
  findings: string[];
  client?: Anthropic;
}): Promise<StageResult<string>> {
  const client = opts.client ?? new Anthropic();
  const t = Date.now();

  const task =
    `\n\n## Your task right now\n` +
    `Write the week note, and nothing else. The week is already built:\n` +
    opts.sessions.map((s) => `- ${s.dow} ${s.session_name}: ${s.names.join(", ")}`).join("\n") +
    (opts.findings.length
      ? `\n\nThese checks flagged the finished week. Answer the ones that matter in the note — ` +
        `say what you chose and why. Do not list them back.\n` +
        opts.findings.map((f) => `- ${f}`).join("\n")
      : "") +
    `\n\nOne paragraph. What this week is for, and what changed from last week and why. If you` +
    ` dropped or moved something because of what they told you, say so explicitly — a plan` +
    ` that explains itself is the whole point.`;

  const res = await client.messages.parse({
    model: MODEL,
    max_tokens: 2000,
    thinking: { type: "adaptive" },
    output_config: { effort: "low", format: zodOutputFormat(WeekNoteSchema) },
    system: blocks(opts.context, opts.weekStart, opts.weekNumber, opts.notes, opts.weekEnd),
    messages: [{ role: "user", content: task }],
  });

  if (!res.parsed_output) throw new Error("The week note did not match the schema.");
  return {
    value: res.parsed_output.week_note,
    inputTokens: res.usage.input_tokens,
    outputTokens: res.usage.output_tokens,
    seconds: (Date.now() - t) / 1000,
  };
}

function isoDowOf(iso: string): number {
  const d = new Date(`${iso}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}
