import { NextResponse } from "next/server";

import { getUser } from "@/lib/supabase/server";
import { advanceGeneration, serviceClient } from "@/lib/coach/run-generation";

/**
 * Runs a pending generation to completion, inside a request that is allowed to take as
 * long as it needs.
 *
 * This exists because the previous model cannot work on serverless. `requestPlan` created
 * the row and then did `void work.catch(() => {})` — a detached promise. The Server Action
 * returns its response in milliseconds, the platform freezes the instance, and the work
 * that was going to write the plan is killed mid-flight. Nothing writes the result and
 * nothing writes a failure, so the row sits at `generating` and the screen counts upwards.
 * Observed in real use: 1257 seconds and climbing on a job that takes about 108.
 *
 * A route handler fixes it by making the work the response rather than something that
 * happens after it. The function stays alive because the client is still waiting.
 *
 * **One stage per request.** The project is on Vercel Hobby, where a function is capped at
 * 60 seconds and no setting raises it — so a complete generation (89–108s measured) could
 * never finish here however the handler was written. Each call now does one step: the
 * shape of the week (~13s), then one session (~10s), then the week note. The client calls
 * until it is told `done`.
 *
 * Progress is persisted on the row rather than held in the process, so a dropped
 * connection or a killed function costs one step instead of the week.
 *
 * `maxDuration` stays declared for the case where the project moves to a plan that honours
 * it; it is a ceiling, not a target, and nothing here needs more than about 20 seconds.
 */
export const maxDuration = 300;
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  const user = await getUser();
  if (!user) {
    return NextResponse.json({ ok: false, error: "Not signed in." }, { status: 401 });
  }

  // Everything is driven from the row: which week, which span, how far it got, what the
  // user said at the check-in. The client sends nothing, so it cannot ask for a different
  // week than the one it was shown and a retry cannot smuggle in different inputs.
  const result = await advanceGeneration(serviceClient(), user.id);

  if (!result.ok) {
    return NextResponse.json({ ok: false, error: result.error }, { status: 409 });
  }
  return NextResponse.json({
    ok: true,
    done: result.done,
    stage: result.stage,
    step: result.step,
    total: result.total,
    weekPlanId: result.weekPlanId,
  });
}
