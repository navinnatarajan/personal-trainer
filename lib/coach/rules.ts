/**
 * Coaching rules — the correction history.
 *
 * Everything else in lib/coach builds a *state snapshot*: what is true about the user
 * right now. This holds what the system learned about how to *read* them, which is a
 * different kind of knowledge and the one that makes week thirty better than week three.
 *
 * The distinction is worth keeping sharp:
 *
 *   constraint — the user declares it, the coach obeys. "No calf raises."
 *   rule       — the system was wrong about something and noticed. "The second tricep
 *                exercise in a session is not a strength measurement."
 *
 * Constraints come from the athlete. Rules come from being wrong.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

export type RuleOrigin = "observed" | "correction" | "stated";
export type RuleStatus = "active" | "superseded" | "retired";

export interface CoachingRule {
  id: string;
  rule: string;
  rationale: string;
  origin: RuleOrigin;
  status: RuleStatus;
  exerciseName: string | null;
  sourceWeek: number | null;
  priority: number;
  createdAt: string;
  lastSeenAt: string | null;
}

export interface NewRule {
  rule: string;
  rationale: string;
  origin: RuleOrigin;
  exerciseName?: string | null;
  sourceWeek?: number | null;
  sourceNote?: string | null;
  /** Omitted takes the default for the origin: a correction outranks an observation. */
  priority?: number;
}

/**
 * Default weight by origin.
 *
 * A correction outranks an observation because the athlete's report outranks the model —
 * in fourteen weeks of real coaching the athlete was right in every disagreement about
 * their own body or their own gym. A stated preference sits between: deliberate, but not
 * evidence of the system having been wrong.
 */
export function defaultPriority(origin: RuleOrigin): number {
  switch (origin) {
    case "correction":
      return 20;
    case "stated":
      return 10;
    case "observed":
      return 0;
  }
}

/** Active rules, highest priority first. Read on every generation. */
export async function activeRules(
  db: SupabaseClient,
  userId: string,
): Promise<CoachingRule[]> {
  const { data, error } = await db
    .from("coaching_rules")
    .select(
      "id, rule, rationale, origin, status, exercise_name, source_week, priority, created_at, last_seen_at",
    )
    .eq("user_id", userId)
    .eq("status", "active")
    .order("priority", { ascending: false })
    .order("created_at", { ascending: false });

  if (error) throw error;
  return (data ?? []).map(toRule);
}

export async function allRules(
  db: SupabaseClient,
  userId: string,
): Promise<CoachingRule[]> {
  const { data, error } = await db
    .from("coaching_rules")
    .select(
      "id, rule, rationale, origin, status, exercise_name, source_week, priority, created_at, last_seen_at",
    )
    .eq("user_id", userId)
    .order("status")
    .order("priority", { ascending: false })
    .order("created_at", { ascending: false });

  if (error) throw error;
  return (data ?? []).map(toRule);
}

export async function addRule(
  db: SupabaseClient,
  userId: string,
  rule: NewRule,
): Promise<CoachingRule> {
  const { data, error } = await db
    .from("coaching_rules")
    .insert({
      user_id: userId,
      rule: rule.rule.trim(),
      rationale: rule.rationale.trim(),
      origin: rule.origin,
      exercise_name: rule.exerciseName ?? null,
      source_week: rule.sourceWeek ?? null,
      source_note: rule.sourceNote ?? null,
      priority: rule.priority ?? defaultPriority(rule.origin),
    })
    .select(
      "id, rule, rationale, origin, status, exercise_name, source_week, priority, created_at, last_seen_at",
    )
    .single();

  if (error) throw error;
  return toRule(data);
}

/**
 * Replaces one rule with another, keeping both.
 *
 * Superseding rather than editing in place: a rule history that cannot be read is one
 * that cannot be audited, and the question "why did the coach start doing this?" is
 * exactly what a correction history exists to answer.
 */
export async function supersedeRule(
  db: SupabaseClient,
  userId: string,
  oldRuleId: string,
  replacement: NewRule,
): Promise<CoachingRule> {
  const created = await addRule(db, userId, replacement);

  const { error } = await db
    .from("coaching_rules")
    .update({ status: "superseded", superseded_by: created.id })
    .eq("id", oldRuleId)
    .eq("user_id", userId);

  if (error) throw error;
  return created;
}

/** Retires a rule that no longer applies, without pretending it never did. */
export async function retireRule(
  db: SupabaseClient,
  userId: string,
  ruleId: string,
): Promise<void> {
  const { error } = await db
    .from("coaching_rules")
    .update({ status: "retired" })
    .eq("id", ruleId)
    .eq("user_id", userId);
  if (error) throw error;
}

/** Marks rules as still relevant, so disuse can be distinguished from being wrong. */
export async function touchRules(
  db: SupabaseClient,
  userId: string,
  ruleIds: ReadonlyArray<string>,
): Promise<void> {
  if (!ruleIds.length) return;
  const { error } = await db
    .from("coaching_rules")
    .update({ last_seen_at: new Date().toISOString() })
    .eq("user_id", userId)
    .in("id", [...ruleIds]);
  if (error) throw error;
}

/**
 * Renders rules for the prompt.
 *
 * Grouped by origin rather than listed flat, because where a rule came from changes how
 * much weight it should carry — and a corrections block the model can see as corrections
 * is more useful than twenty undifferentiated imperatives.
 */
export function renderRules(rules: ReadonlyArray<CoachingRule>): string {
  if (!rules.length) return "";

  const L: string[] = [];
  L.push("## What you have learned about this person");
  L.push(
    "These were written from specific sessions, not assumed. They outrank your general" +
      " coaching instincts where the two disagree.",
  );
  L.push("");

  const groups: Array<[RuleOrigin, string]> = [
    ["correction", "They corrected you on these. Do not re-litigate them."],
    ["stated", "They told you these directly."],
    ["observed", "You worked these out from their data."],
  ];

  for (const [origin, heading] of groups) {
    const inGroup = rules.filter((r) => r.origin === origin);
    if (!inGroup.length) continue;

    L.push(`**${heading}**`);
    for (const r of inGroup) {
      const scope = r.exerciseName ? `[${r.exerciseName}] ` : "";
      L.push(`- ${scope}${r.rule}`);
      L.push(`  _Why: ${r.rationale}_`);
    }
    L.push("");
  }

  return L.join("\n").trimEnd();
}

/* eslint-disable @typescript-eslint/no-explicit-any */
function toRule(r: any): CoachingRule {
  return {
    id: r.id,
    rule: r.rule,
    rationale: r.rationale,
    origin: r.origin,
    status: r.status,
    exerciseName: r.exercise_name ?? null,
    sourceWeek: r.source_week ?? null,
    priority: r.priority ?? 0,
    createdAt: r.created_at,
    lastSeenAt: r.last_seen_at ?? null,
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */
