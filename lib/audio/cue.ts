/**
 * Audio cues for the session logger.
 *
 * The problem being solved: when a set is ticked the rest timer starts, and the only way
 * to know it has finished is to pick the phone up and look. A sound makes the rest
 * hands-off, which is the difference between the logger helping and the logger being one
 * more thing to manage mid-set.
 *
 * The constraint that shapes all of this: **iOS will not play audio that was not started
 * from a user gesture.** An AudioContext created outside a tap begins life "suspended",
 * and a beep scheduled on it is silently dropped — no error, no sound, and nothing to
 * debug from. So the context is created and resumed inside the Start tap, when a gesture
 * is definitely in hand, and reused for the rest of the session.
 *
 * A generated tone rather than an audio file: no asset to load, nothing to fail on gym
 * wifi, and no decode latency on the first cue of the session.
 */

type Ctor = typeof AudioContext;

let ctx: AudioContext | null = null;
let unlocked = false;

function audioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (ctx) return ctx;
  const Ctx: Ctor | undefined =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: Ctor }).webkitAudioContext;
  if (!Ctx) return null;
  try {
    ctx = new Ctx();
    return ctx;
  } catch {
    return null;
  }
}

/**
 * Call this from inside a click or touch handler, once per session.
 *
 * Plays a near-silent blip as well as resuming: on some iOS versions resume() alone
 * leaves the context unusable until something has actually been rendered through it.
 */
export function unlockAudio(): void {
  const c = audioContext();
  if (!c) return;
  void c.resume().catch(() => {});
  try {
    const osc = c.createOscillator();
    const gain = c.createGain();
    // Not zero: an entirely silent node is optimised away on some implementations, which
    // defeats the point of rendering something.
    gain.gain.value = 0.0001;
    osc.connect(gain).connect(c.destination);
    osc.start();
    osc.stop(c.currentTime + 0.01);
    unlocked = true;
  } catch {
    // Nothing to do. A failure here means cues will be silent, which is a degraded
    // experience and not a broken one.
  }
}

export function audioUnlocked(): boolean {
  return unlocked;
}

/**
 * Schedules two rising notes for `delaySec` from now. Returns a cancel function.
 *
 * Scheduled on the audio clock rather than with setTimeout, and that is the whole point.
 * A phone locks or the tab is backgrounded during almost every rest, and browsers throttle
 * or suspend background timers — a setTimeout beep arrives late or never, which is exactly
 * when the cue is most needed. WebAudio start times are sample-accurate and rendered on
 * the audio thread, so the beep lands on time with the screen off.
 *
 * It also means no polling, no effect, and no state to clear.
 *
 * Deliberately short and mid-range: it has to cut through gym noise from a phone speaker
 * on a bench without being the sort of alarm that makes other people look.
 */
export function scheduleRestCue(delaySec: number): () => void {
  const c = audioContext();
  if (!c || c.state === "suspended") return () => {};
  const base = c.currentTime + Math.max(0, delaySec);
  const nodes: OscillatorNode[] = [];
  for (const [i, freq] of [660, 880].entries()) {
    try {
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      const at = base + i * 0.16;
      // Ramped rather than switched: an abrupt gain change is a click, and two clicks
      // read as a glitch rather than a cue.
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(0.28, at + 0.02);
      gain.gain.linearRampToValueAtTime(0, at + 0.15);
      osc.connect(gain).connect(c.destination);
      osc.start(at);
      osc.stop(at + 0.16);
      nodes.push(osc);
    } catch {
      break;
    }
  }
  return () => {
    for (const n of nodes) {
      try {
        n.stop();
      } catch {
        // Already stopped, or never started. Either way there is nothing to cancel.
      }
    }
  };
}

/* ------------------------------------------------------------------ *
 * Speech
 * ------------------------------------------------------------------ */

/**
 * Speaks a line, if the browser can and the user has not muted cues.
 *
 * SpeechSynthesis rather than a text-to-speech API: free, offline, no key, no latency and
 * no per-session cost. The voice is robotic, and that is the honest trade for needing no
 * infrastructure at all — swapping in generated audio later changes nothing above this
 * function.
 */
export function speak(text: string, opts: { rate?: number } = {}): void {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  try {
    const u = new SpeechSynthesisUtterance(text);
    // Slightly quick: a recap read at the default rate outlasts the user's interest.
    u.rate = opts.rate ?? 1.05;
    window.speechSynthesis.speak(u);
  } catch {
    // Unsupported or blocked. Silence is the correct fallback.
  }
}

export function stopSpeaking(): void {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // Nothing to do.
  }
}

export function speechAvailable(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}
