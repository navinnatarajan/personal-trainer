import { describe, expect, it } from "vitest";
import {
  PRINCIPLES,
  checkActualAgainstPrinciples,
  checkPlanAgainstPrinciples,
  groupFrequency,
  renderPrinciples,
  type SessionGroups,
} from "./principles";

const s = (
  date: string,
  dow: number,
  groups: string[],
  isRest = false,
): SessionGroups => ({ date, dow, groups, isRest });

/** His live week, which violates both of the principles he proposed. */
const LIVE_WEEK: SessionGroups[] = [
  s("2026-12-03", 4, ["Back", "Chest", "Legs", "Shoulders"]),
  s("2026-12-04", 5, ["Back", "Chest", "Shoulders", "Triceps"]),
  s("2026-12-05", 6, ["Core"], true),
  s("2026-12-06", 7, ["Back", "Core", "Legs", "Shoulders"]),
];

const base = {
  sessions: LIVE_WEEK,
  sessionsPerWeek: 3,
  split: "coach_decides" as const,
  dayBudgets: [30, 30, 60],
  unusedBudgets: [30, 30, 30, 60],
};

describe("every principle is usable", () => {
  it("has a statement and a rationale, and at least one checker", () => {
    for (const p of PRINCIPLES) {
      expect(p.statement.length, p.slug).toBeGreaterThan(20);
      expect(p.rationale.length, p.slug).toBeGreaterThan(20);
      expect(Boolean(p.checkPlan || p.checkActual), p.slug).toBe(true);
    }
  });

  it("has unique slugs, so a finding always names one principle", () => {
    const slugs = PRINCIPLES.map((p) => p.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
  });
});

describe("checkPlan on his actual live week", () => {
  const found = checkPlanAgainstPrinciples(base);
  const msg = found.map((f) => f.message).join(" | ");

  // The four consecutive-day repeats computed from the real plan.
  it("catches the consecutive-day repeats", () => {
    const con = found.filter((f) => f.principle === "no-consecutive-same-group");
    expect(con).toHaveLength(1);
    expect(con[0].message).toContain("Thu and Fri");
    expect(con[0].message).toContain("Back");
    expect(con[0].message).toContain("Chest");
    expect(con[0].message).toContain("Shoulders");
  });

  it("does not count the rest day as a training day", () => {
    // Sat is rest with Core, Sun has Core. Without the rest exemption that would read as
    // a consecutive-day repeat on Core.
    expect(msg).not.toContain("Sat and Sun");
  });

  it("catches the under-served groups", () => {
    const freq = found.filter((f) => f.principle === "group-frequency").map((f) => f.message);
    expect(freq.join(" ")).toContain("Biceps gets no direct work");
  });

  // Triceps appears once in the live week, which meets the secondary-group target of at
  // least one direct session, so it must NOT be reported. Only the four primary groups are
  // held to twice a week — that is the whole point of the tiering.
  it("holds secondary groups to once, not twice", () => {
    const freq = found.filter((f) => f.principle === "group-frequency").map((f) => f.message);
    expect(freq.join(" ")).not.toContain("Triceps");
    const noArms = checkPlanAgainstPrinciples({
      ...base,
      sessions: LIVE_WEEK.map((x) =>
        x.isRest ? x : { ...x, groups: x.groups.filter((g) => g !== "Triceps") },
      ),
    });
    expect(
      noArms.filter((f) => f.principle === "group-frequency").map((f) => f.message).join(" "),
    ).toContain("Triceps gets no direct work");
  });

  it("does not complain about groups that are served", () => {
    const freq = found.filter((f) => f.principle === "group-frequency").map((f) => f.message);
    expect(freq.join(" ")).not.toContain("Back ");
    expect(freq.join(" ")).not.toContain("Legs ");
  });

  it("flags the capacity shortfall with the number in it", () => {
    const cap = found.find((f) => f.principle === "weekly-capacity");
    expect(cap).toBeUndefined(); // 30+30+60 is 48, which clears the floor
    const short = checkPlanAgainstPrinciples({ ...base, dayBudgets: [30, 30, 30] });
    expect(short.find((f) => f.principle === "weekly-capacity")!.message).toContain("36 sets");
  });

  it("says nothing about the split while the coach is choosing", () => {
    expect(found.some((f) => f.principle === "split-matches-sessions")).toBe(false);
  });

  it("flags upper/lower on three days once that is the choice", () => {
    const f = checkPlanAgainstPrinciples({ ...base, split: "upper_lower" });
    expect(f.find((x) => x.principle === "split-matches-sessions")!.message).toContain("1.5");
  });

  it("every finding names its principle", () => {
    for (const f of found) expect(PRINCIPLES.some((p) => p.slug === f.principle)).toBe(true);
  });
});

// Added when Glutes entered SECONDARY_GROUPS. The user whose library has no glute
// movement must not be told his plan is missing glute work — he cannot act on it, and the
// model is instructed to answer every finding.
describe("gaps the user cannot close are not reported", () => {
  const noGlutes: SessionGroups[] = [
    s("2026-12-07", 1, ["Chest", "Back", "Legs", "Shoulders", "Biceps", "Core"]),
    s("2026-12-09", 3, ["Chest", "Back", "Legs", "Shoulders", "Triceps", "Core"]),
    s("2026-12-11", 5, ["Chest", "Back", "Legs", "Shoulders", "Biceps", "Triceps"]),
  ];
  const input = {
    sessions: noGlutes,
    sessionsPerWeek: 3,
    split: "full_body" as const,
    dayBudgets: [60, 60, 60],
    unusedBudgets: [],
  };

  it("reports the gap when the library has glute movements", () => {
    const found = checkPlanAgainstPrinciples({
      ...input,
      availableGroups: ["Chest", "Back", "Legs", "Glutes", "Shoulders", "Biceps", "Triceps", "Core"],
    });
    expect(found.map((f) => f.message).join(" ")).toContain("Glutes gets no direct work");
  });

  it("stays silent when the library has none", () => {
    const found = checkPlanAgainstPrinciples({
      ...input,
      availableGroups: ["Chest", "Back", "Legs", "Shoulders", "Biceps", "Triceps", "Core"],
    });
    expect(found).toEqual([]);
  });

  it("checks everything when no library is given, rather than nothing", () => {
    const found = checkPlanAgainstPrinciples(input);
    expect(found.map((f) => f.message).join(" ")).toContain("Glutes");
  });

  it("an empty library is not the same as an absent one", () => {
    expect(checkPlanAgainstPrinciples({ ...input, availableGroups: [] })).toEqual([]);
  });
});

describe("a clean week produces no findings", () => {
  it("passes full body on Mon, Wed, Fri with long enough sessions", () => {
    const clean: SessionGroups[] = [
      s("2026-12-07", 1, ["Chest", "Back", "Legs", "Shoulders", "Biceps", "Core"]),
      s("2026-12-09", 3, ["Chest", "Back", "Legs", "Shoulders", "Triceps", "Core"]),
      s("2026-12-11", 5, ["Chest", "Back", "Legs", "Shoulders", "Biceps", "Triceps"]),
    ];
    const found = checkPlanAgainstPrinciples({
      sessions: clean,
      sessionsPerWeek: 3,
      split: "full_body",
      dayBudgets: [60, 60, 60],
      unusedBudgets: [],
      // Spelled out rather than omitted: this fixture has no glute work, and with Glutes
      // in SECONDARY_GROUPS an omitted library would correctly flag it.
      availableGroups: ["Chest", "Back", "Legs", "Shoulders", "Biceps", "Triceps", "Core"],
    });
    expect(found).toEqual([]);
  });
});

describe("checkActual", () => {
  it("reports the average against the target rather than a raw count", () => {
    const found = checkActualAgainstPrinciples({
      performed: [
        s("2026-11-30", 1, ["Chest", "Back"]),
        s("2026-12-07", 1, ["Chest", "Back"]),
      ],
      weeks: 4,
    });
    const legs = found.find((f) => f.message.startsWith("Legs"));
    expect(legs!.message).toContain("was not trained at all in the last 4 weeks");
    const chest = found.find((f) => f.message.startsWith("Chest"));
    expect(chest!.message).toContain("averaged 0.5 sessions a week");
  });

  // Added because the live review produced no consecutive-day findings, and "clean" and
  // "not wired" look identical from the outside. This asserts the check fires.
  it("catches back-to-back days sharing a group, and the pair of dates", () => {
    const found = checkActualAgainstPrinciples({
      performed: [
        s("2026-12-03", 4, ["Chest", "Biceps"]),
        s("2026-12-04", 5, ["Chest", "Shoulders"]),
      ],
      weeks: 1,
    });
    const con = found.filter((f) => f.principle === "no-consecutive-same-group");
    expect(con).toHaveLength(1);
    expect(con[0].message).toContain("Chest");
    expect(con[0].message).toContain("12-03");
    expect(con[0].message).toContain("12-04");
    // Only the shared group is named — Biceps and Shoulders were not back to back.
    expect(con[0].message).not.toContain("Biceps");
  });

  it("stays quiet when consecutive days share no group", () => {
    const found = checkActualAgainstPrinciples({
      performed: [
        s("2026-12-03", 4, ["Chest"]),
        s("2026-12-04", 5, ["Legs"]),
      ],
      weeks: 1,
    });
    expect(found.filter((f) => f.principle === "no-consecutive-same-group")).toEqual([]);
  });

  it("is quiet when the window met the target", () => {
    const week = (d: string, dow: number) => s(d, dow, [...["Chest","Back","Legs","Shoulders"]]);
    const found = checkActualAgainstPrinciples({
      performed: [week("2026-12-07", 1), week("2026-12-09", 3)],
      weeks: 1,
    });
    expect(found.filter((f) => f.principle === "group-frequency")).toEqual([]);
  });
});

describe("renderPrinciples", () => {
  it("includes every principle's statement and reasoning", () => {
    const text = renderPrinciples();
    for (const p of PRINCIPLES) {
      expect(text, p.slug).toContain(p.title);
      expect(text, p.slug).toContain(p.statement.split(".")[0]);
    }
    expect(text).toContain("*Why:*");
  });

  // The figures in the prompt come from the same function the checks use, so they cannot
  // drift from each other.
  it("quotes capacity figures computed rather than written", () => {
    expect(renderPrinciples()).toContain("36 sets for three short sessions");
    expect(renderPrinciples()).toContain("60 for four with a long weekend");
  });
});

describe("groupFrequency", () => {
  const twoWeeks = [
    s("2026-12-01", 2, ["Chest", "Back", "Biceps"]),
    s("2026-12-03", 4, ["Chest", "Legs"]),
    s("2026-12-08", 2, ["Chest", "Back"]),
    s("2026-12-10", 4, ["Chest", "Legs", "Shoulders"]),
  ];

  it("reports sessions a week against the tier's target", () => {
    const rows = groupFrequency({ performed: twoWeeks, weeks: 2 });
    const by = new Map(rows.map((r) => [r.group, r]));
    expect(by.get("Chest")).toMatchObject({ perWeek: 2, target: 2, tier: "primary", met: true });
    expect(by.get("Back")).toMatchObject({ perWeek: 1, target: 2, met: false });
    expect(by.get("Shoulders")).toMatchObject({ perWeek: 0.5, target: 2, met: false });
    expect(by.get("Biceps")).toMatchObject({ perWeek: 0.5, target: 1, tier: "secondary" });
  });

  it("puts primary groups first, worst-served at the top of each tier", () => {
    const rows = groupFrequency({ performed: twoWeeks, weeks: 2 });
    const tiers = rows.map((r) => r.tier);
    expect(tiers.indexOf("secondary")).toBe(tiers.lastIndexOf("primary") + 1);

    const primary = rows.filter((r) => r.tier === "primary");
    const ratios = primary.map((r) => r.perWeek / r.target);
    expect(ratios).toEqual([...ratios].sort((a, b) => a - b));
  });

  // The numbers behind a bar and the sentence in a finding come from one source, so they
  // cannot disagree about the same week — which is the reason this function exists.
  it("agrees with the finding checkActual produces for the same input", () => {
    const input = { performed: twoWeeks, weeks: 2 };
    const rows = groupFrequency(input);
    const findings = checkActualAgainstPrinciples(input)
      .filter((f) => f.principle === "group-frequency")
      .map((f) => f.message)
      .join(" ");

    for (const r of rows.filter((x) => x.tier === "primary" && !x.met)) {
      expect(findings, r.group).toContain(r.group);
    }
    for (const r of rows.filter((x) => x.tier === "primary" && x.met)) {
      expect(findings).not.toContain(`${r.group} averaged`);
    }
  });

  it("omits groups the user cannot train", () => {
    const rows = groupFrequency({
      performed: twoWeeks,
      weeks: 2,
      availableGroups: ["Chest", "Back"],
    });
    expect(rows.map((r) => r.group)).toEqual(["Back", "Chest"]);
  });

  it("never divides by zero weeks", () => {
    const rows = groupFrequency({ performed: twoWeeks, weeks: 0 });
    expect(rows.every((r) => Number.isFinite(r.perWeek))).toBe(true);
  });
});
