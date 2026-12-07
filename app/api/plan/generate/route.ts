import { NextResponse } from "next/server";

import { getUser } from "@/lib/supabase/server";
import { resumeGeneration, serviceClient } from "@/lib/coach/run-generation";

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
 * `maxDuration` is the load-bearing line. A measured generation is 70–110 seconds, so the
 * platform default (15s on Vercel Pro) would kill this too, silently and in the same way.
 * 300 is the Pro ceiling. On Hobby the ceiling is 60s, which is below the job — see
 * docs/DECISIONS.md, because that is a hosting decision rather than a code one.
 */
export const maxDuration = 300;
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  const user = await getUser();
  if (!user) {
    return NextResponse.json({ ok: false, error: "Not signed in." }, { status: 401 });
  }

  // Everything is driven from the row: which week, which span, what the user said at the
  // check-in. The client sends nothing, so it cannot ask for a different week than the one
  // it was shown, and a retry cannot smuggle in different inputs.
  const result = await resumeGeneration(serviceClient(), user.id);

  if (!result.ok) {
    return NextResponse.json({ ok: false, error: result.error }, { status: 409 });
  }
  return NextResponse.json({ ok: true, weekPlanId: result.weekPlanId });
}
