/**
 * Coaching voice.
 *
 * Two voices, not four. Four means four prompt variants to read and judge, and the
 * judgement never arrives — the fourth gets picked once and never evaluated. Professional
 * is the default because it is the one that stays readable when the news is bad.
 *
 * The prompt instruction is deliberately about *register* rather than vocabulary. Telling
 * a model to "be sassy" produces catchphrases; telling it what to do with a missed target
 * produces a voice.
 */
export type Tone = "professional" | "sassy";

export const TONES: Tone[] = ["professional", "sassy"];

export function isTone(value: unknown): value is Tone {
  return value === "professional" || value === "sassy";
}

export const TONE_LABEL: Record<Tone, string> = {
  professional: "Professional",
  sassy: "Sassy",
};

export const TONE_BLURB: Record<Tone, string> = {
  professional: "Plain and direct. Says what to do and why.",
  sassy: "Still accurate, but it will give you grief about the set you dropped.",
};

/**
 * The instruction appended to the volatile context block.
 *
 * NOT part of the cached system prefix. The system prompt and exercise library are cache
 * breakpoints, and a per-user tone in front of them would give every tone its own cache
 * entry and invalidate everything after it. Tone is stable per user but varies between
 * them, which is exactly the shape that belongs after the breakpoints.
 */
export function toneInstruction(tone: Tone): string {
  if (tone === "sassy") {
    return [
      "## Voice",
      "",
      "Write the coaching notes and week note with some edge. Dry, a bit arch, happy to",
      "needle him about a set he dropped or a lift he has been avoiding. Short sentences.",
      "",
      "Hard limits, because the voice is the only thing changing here:",
      "- Never alter a number, a weight, or a rule to make a line land better.",
      "- Never mock an injury, an illness, or a constraint he did not choose.",
      "- When the news is genuinely bad — a regression, a medical limit — drop the edge",
      "  entirely and say it plainly. A joke there reads as not having noticed.",
    ].join("\n");
  }
  return [
    "## Voice",
    "",
    "Write the coaching notes and week note plainly and directly. Say what to do and the",
    "reason for it. No hype, no exclamation marks, no motivational framing. Assume he",
    "reads the number first and the sentence only if it tells him something the number",
    "did not.",
  ].join("\n");
}

/* ------------------------------------------------------------------ *
 * Spoken recap
 * ------------------------------------------------------------------ */

export interface RecapFacts {
  sets: number;
  minutes: number;
  budgetMin: number | null;
  /**
   * Exercises where every prescribed set reached its rep target.
   *
   * Deliberately NOT "earned a weight increase": that decision belongs to
   * lib/progression.ts, which weighs the rep range, the increment and whether the session
   * was representative. Restating it here would be a second copy of the rule, drifting.
   */
  hitTarget: string[];
  /** Exercises prescribed but never logged. */
  skipped: string[];
}

/**
 * One short spoken summary.
 *
 * Read aloud, so it is written for the ear: no parentheses, no numbers that need a glance
 * to parse, and short enough to finish before he has put the phone down. Facts come from
 * the session rather than being generated, so the voice cannot invent a lift he did not do.
 */
export function spokenRecap(tone: Tone, f: RecapFacts): string {
  const time =
    f.budgetMin === null
      ? `${f.minutes} minutes`
      : f.minutes > f.budgetMin
        ? `${f.minutes} minutes, ${f.minutes - f.budgetMin} over budget`
        : `${f.minutes} minutes, inside your ${f.budgetMin}`;

  if (tone === "sassy") {
    const lines = [`${f.sets} sets in ${time}.`];
    if (f.hitTarget.length) {
      lines.push(`${joinList(f.hitTarget)} hit every set. Took you long enough.`);
    }
    if (f.skipped.length) {
      lines.push(`You skipped ${joinList(f.skipped)}. I noticed.`);
    }
    if (!f.hitTarget.length && !f.skipped.length) {
      lines.push("Nothing hit the top. Fine. That is most sessions.");
    }
    return lines.join(" ");
  }

  const lines = [`${f.sets} sets logged in ${time}.`];
  if (f.hitTarget.length) {
    lines.push(`${joinList(f.hitTarget)} hit the target on every set.`);
  }
  if (f.skipped.length) lines.push(`Not logged: ${joinList(f.skipped)}.`);
  if (!f.hitTarget.length && !f.skipped.length) {
    lines.push("Everything prescribed was logged, and nothing reached the top of its range.");
  }
  return lines.join(" ");
}

/** "a, b and c" — spoken, so an Oxford comma reads as a pause in the wrong place. */
function joinList(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}
