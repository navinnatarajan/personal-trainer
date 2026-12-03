import { createClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { assembleCoachContext } from "./assemble";
import { renderContext } from "./prompts";

const e = (() => {
  const o: Record<string, string> = {};
  for (const l of readFileSync(".env.local", "utf8").split("\n")) {
    const i = l.indexOf("="); const t = l.trim();
    if (!t || t.startsWith("#") || i < 0) continue;
    o[l.slice(0, i).trim()] = l.slice(i + 1).trim();
  }
  return { ...o, ...process.env } as Record<string, string>;
})();

const USER = "7e450fac-ac37-4b2e-b271-ca3afc6ae63f";

describe("the progression block the model is given", () => {
  // Regression. An exercise with no logged sets may still carry an imported baseline
  // from the Dashboard sheet. The prompt used to render every no-history exercise as
  // "prescribe no weight", discarding a number progression.ts had already computed, so
  // Incline Press (Hammer) reached the rack as "find it" despite a known 45 lb start.
  it("passes a known baseline through instead of saying 'no weight'", async () => {
    const db = createClient(e.NEXT_PUBLIC_SUPABASE_URL, e.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false },
    });
    const ctx = await assembleCoachContext(db, { userId: USER, currentWeek: 15 });
    const block = renderContext(ctx, "2026-12-03", 15, null, "2026-12-06");

    const seeded = ctx.progression.filter(
      (p) => p.action === "establish_baseline" && p.nextWeight > 0,
    );
    const unknown = ctx.progression.filter(
      (p) => p.action === "establish_baseline" && p.nextWeight <= 0,
    );

    // There is at least one of each in the real data, or this test proves nothing.
    expect(seeded.length).toBeGreaterThan(0);
    expect(unknown.length).toBeGreaterThan(0);

    for (const p of seeded) {
      const name = ctx.exerciseNames[p.exerciseId];
      const line = block.split("\n").find((l) => l.startsWith(`- ${name} ->`));
      expect(line, `${name} should carry its baseline weight`).toBeTruthy();
      expect(line).toContain(`${p.nextWeight} lb`);
    }

    // And the genuinely unknown ones must still be weightless, not given a fake 0 lb.
    for (const p of unknown) {
      const name = ctx.exerciseNames[p.exerciseId];
      expect(block).toContain(`- ${name}`);
      expect(block).not.toContain(`- ${name} -> 0 lb`);
    }

    console.log(
      "\nseeded baselines passed to the model:\n" +
        seeded.map((p) => `  ${ctx.exerciseNames[p.exerciseId]} -> ${p.nextWeight} lb`).join("\n") +
        "\nno baseline at all (correctly weightless):\n" +
        unknown.map((p) => `  ${ctx.exerciseNames[p.exerciseId]}`).join("\n"),
    );
  }, 60_000);
});
