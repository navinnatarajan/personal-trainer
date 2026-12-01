#!/usr/bin/env node
/**
 * Seeds the coaching rules distilled from docs/method/coaching-method-navin.md.
 *
 * These are the user-specific half of that document: things learned about reading *this*
 * person, which do not belong in the system prompt because they are not general coaching
 * judgment. The general half is already in lib/coach/prompts.ts.
 *
 * Each rule carries the observation that produced it, so it can be re-judged later. A
 * rule nobody can re-judge is a rule nobody can retire.
 *
 * Idempotent: a rule whose text already exists is skipped rather than duplicated.
 *
 * Usage:
 *   node scripts/seed-rules.mjs                      # dry run
 *   node scripts/seed-rules.mjs --apply --user <uuid>
 */

import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const USER_ID = args.includes("--user") ? args[args.indexOf("--user") + 1] : process.env.IMPORT_USER_ID;

function env() {
  const out = {};
  try {
    for (const line of readFileSync(".env.local", "utf8").split("\n")) {
      const i = line.indexOf("=");
      const t = line.trim();
      if (!t || t.startsWith("#") || i < 0) continue;
      out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
    }
  } catch { /* fall through to process.env */ }
  return { ...out, ...process.env };
}

/**
 * Corrections carry the most weight: the athlete was right in every disagreement about
 * their own body or their own gym across fourteen weeks.
 */
const RULES = [
  {
    rule: "Never schedule leg press the day after PT. The day before is fine.",
    rationale:
      "PT is itself a leg session, roughly twice a week. Stacking leg press onto the day after produced a session he could not complete, and he corrected the sequencing himself.",
    origin: "correction",
    source_week: 12,
  },
  {
    rule: "When his report of a session contradicts the stored data, the stored data is wrong.",
    rationale:
      "Reported sets went missing and the first assumption was logging discipline. The real cause was a rest-timer bar intercepting taps on the last set row. The user reporting that the tool lost their data is a bug report.",
    origin: "correction",
    source_week: 11,
  },
  {
    rule: "Prescribe an explicit rep target for every set, never a range to interpret.",
    rationale:
      "Lat pulldown sat at 140 for 8/8/8 for weeks. Told to open at ten, he produced 10/9/8/8 immediately — the eights were him stopping at the number he believed was the target, not a ceiling.",
    origin: "observed",
    exercise_name: null,
    source_week: 13,
  },
  {
    rule: "Hold Tricep Pushdown (Flat Bar) at 40-45 lb for 12-15 reps and progress it by reps, never by load.",
    rationale:
      "It follows 36 reps of machine tricep extensions in the same session. The weight dropping from 50 to 40 was pre-fatigue, not regression, and progressing it on load records a fake regression every week.",
    origin: "observed",
    exercise_name: "Tricep Pushdown (Flat Bar)",
    source_week: 13,
  },
  {
    rule: "Put Incline Bench (BB) first in its session, before any leg work.",
    rationale:
      "125 lb went 8/8/8/7 when benched first and 8/8/7/7 after three sets of leg press. Placed first and fresh, with the contract stated up front, he hit 8/8/8/8 for the first time in the block.",
    origin: "observed",
    exercise_name: "Incline Bench (BB)",
    source_week: 13,
  },
  {
    rule: "Bias slightly conservative on anything loading the ankle and slightly aggressive on upper body.",
    rationale:
      "Matches the observed error distribution over fourteen weeks: under-prescribing upper body was the most common mistake, five documented instances, while ankle-loaded work needed caution. Uniform caution was wrong in both directions.",
    origin: "observed",
    source_week: 14,
  },
  {
    rule: "Straight sets only. No supersets.",
    rationale: "Stated directly as a standing preference.",
    origin: "stated",
  },
  {
    rule: "Never put two free barbell presses in one thirty-minute session.",
    rationale: "Stated directly. Thirty minutes does not hold two barbell presses and anything else worth doing.",
    origin: "stated",
  },
  {
    rule: "Incline before flat, and triceps before biceps, within a session.",
    rationale: "Stated ordering preference, consistent across the block.",
    origin: "stated",
  },
  {
    rule: "No oblique work: no Russian twists, side bends, or oblique crunches.",
    rationale:
      "Stated directly, and consistent with the v-taper goal — the waist half of the ratio comes from fat loss, and loaded oblique work can thicken it.",
    origin: "stated",
  },
  {
    rule: "Ask about a missing exercise rather than assuming it was skipped; and if an answer does not come twice, stop asking.",
    rationale:
      "Fewer sets than prescribed has consistently meant time or an occupied machine, not quitting. Separately, the same question about which leg curl machine he uses was asked at least four times with no answer — repetition reads as not listening.",
    origin: "observed",
    source_week: 14,
  },
  {
    rule: "Do not build anything that depends on daily nutrition logging, and change a failed ask rather than repeating it.",
    rationale:
      "One complete day of nutrition logged in roughly three months, raised in most check-ins with no behaviour change. Repeating a failed request is a coaching error, not athlete non-compliance.",
    origin: "observed",
    source_week: 14,
  },
];

const e = env();
const db = createClient(e.NEXT_PUBLIC_SUPABASE_URL, e.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const byOrigin = RULES.reduce((acc, r) => ({ ...acc, [r.origin]: (acc[r.origin] ?? 0) + 1 }), {});
console.log(`${RULES.length} rules: ${Object.entries(byOrigin).map(([k, v]) => `${v} ${k}`).join(", ")}\n`);

if (!APPLY) {
  for (const r of RULES) {
    console.log(`  [${r.origin}]${r.exercise_name ? ` {${r.exercise_name}}` : ""}`);
    console.log(`    ${r.rule}`);
  }
  console.log("\nDry run. Re-run with --apply --user <uuid> to write.");
  process.exit(0);
}

if (!USER_ID) {
  console.error("✗ --user <uuid> is required with --apply.");
  process.exit(1);
}

const PRIORITY = { correction: 20, stated: 10, observed: 0 };

const { data: existing, error: readError } = await db
  .from("coaching_rules")
  .select("rule")
  .eq("user_id", USER_ID);
if (readError) throw readError;

const have = new Set((existing ?? []).map((r) => r.rule));
const toInsert = RULES.filter((r) => !have.has(r.rule));

if (!toInsert.length) {
  console.log("All rules already present. Nothing to do.");
  process.exit(0);
}

const { data, error } = await db
  .from("coaching_rules")
  .insert(
    toInsert.map((r) => ({
      user_id: USER_ID,
      rule: r.rule,
      rationale: r.rationale,
      origin: r.origin,
      exercise_name: r.exercise_name ?? null,
      source_week: r.source_week ?? null,
      source_note: "Seeded from docs/method/coaching-method-navin.md",
      priority: PRIORITY[r.origin],
    })),
  )
  .select("id");

if (error) throw error;
console.log(`  inserted  ${data.length}`);
console.log(`  skipped   ${RULES.length - toInsert.length} (already present)`);
console.log("\n✓ Done.");
