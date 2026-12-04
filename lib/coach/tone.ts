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

/*
 * The spoken recap lived here and is gone with the audio feature: the browser's
 * SpeechSynthesis voice was not good enough to keep, and a robotic readout of a session
 * is worse than no readout. Tone itself stays — it still shapes the coaching notes and
 * the week note, which is where it earns its place.
 */
