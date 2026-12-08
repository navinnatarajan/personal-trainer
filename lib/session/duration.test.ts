import { describe, expect, it } from "vitest";

import { sessionMinutes, sessionMs } from "./duration";

describe("sessionMinutes", () => {
  // The case that prompted this: Monday's session was performed in the morning and ticked
  // off in the evening, so the timer saw 27 seconds and the truth was 41 minutes.
  it("lets a reported duration beat a timer that watched the logging", () => {
    expect(sessionMinutes({ activeMs: 27_332, reportedDurationMin: 41 })).toBe(41);
  });

  it("uses the timer when nobody reported anything", () => {
    expect(sessionMinutes({ activeMs: 34 * 60_000, reportedDurationMin: null })).toBe(34);
  });

  it("uses a reported duration when the timer never ran", () => {
    // Imported history: the length is known, the time of day is not.
    expect(sessionMinutes({ activeMs: null, reportedDurationMin: 52 })).toBe(52);
  });

  it("returns null rather than zero for a session the timer barely saw", () => {
    // "0 min" on screen reads as a broken number; null reads as unknown, which is true.
    expect(sessionMinutes({ activeMs: 27_332, reportedDurationMin: null })).toBeNull();
    expect(sessionMinutes({ activeMs: 0, reportedDurationMin: null })).toBeNull();
  });

  it("knows nothing when nothing is recorded", () => {
    expect(sessionMinutes({ activeMs: null, reportedDurationMin: null })).toBeNull();
  });

  it("handles the string a numeric column arrives as over PostgREST", () => {
    expect(sessionMinutes({ activeMs: "2460000", reportedDurationMin: null })).toBe(41);
  });

  it("ignores a nonsense reported value instead of trusting it", () => {
    expect(sessionMinutes({ activeMs: 34 * 60_000, reportedDurationMin: 0 })).toBe(34);
    expect(sessionMinutes({ activeMs: 34 * 60_000, reportedDurationMin: -5 })).toBe(34);
  });

  it("survives a non-numeric activeMs", () => {
    expect(sessionMinutes({ activeMs: "not a number", reportedDurationMin: null })).toBeNull();
  });
});

describe("sessionMs", () => {
  it("agrees with sessionMinutes", () => {
    expect(sessionMs({ activeMs: 27_332, reportedDurationMin: 41 })).toBe(41 * 60_000);
    expect(sessionMs({ activeMs: null, reportedDurationMin: null })).toBeNull();
  });
});
