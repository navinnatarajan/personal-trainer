# Training principles as a first-class layer

Written 2026-12-05, from the request for global workout guidelines — muscle-group frequency,
avoiding consecutive days for the same group — shown as guiding principles for plan design
and used in the end-of-week review.

The request is right, and it points at something larger than two rules.

---

## 1. The real finding: principles live in four places and almost none are visible

| where | what it holds | enforced? | visible to the user? |
|---|---|---|---|
| `COACH_SYSTEM` prose | session shape, split, anchors, warmup budget | partly | **no** |
| `validatePlan` | 15 mechanical checks | yes, as warnings | **no** |
| `coaching_rules` (12 rows) | his own learned rules | **no** | **no** |
| `progression.ts` | double progression | yes | partly, via reasons |

Three consequences, all of them live today:

- **Nothing is measured against what actually happened.** Every check above runs against a
  *plan*. Nothing asks whether the week as performed obeyed anything.
- **The validator cannot see his own rules,** so it reports obedience to one as an error —
  already recorded: it flags `Tricep Pushdown earned 52.5 but the plan says 45` while the
  model is correctly following the stored rule to progress that lift by reps, not load.
- **He has never been able to see any of it.** Twelve coaching rules exist and no screen
  shows them.

So this is not "add two rules". It is: make the principles data, give them checkers, render
them to the prompt, enforce them in the validator, show them with their verdicts, and
re-check them against reality at the end of the week.

## 2. Muscle-group frequency is genuinely absent

Anchor frequency *is* enforced — `validatePlan` requires each anchor lift to appear twice a
week. But that is **per lift**, not per muscle group, and nothing anywhere checks group
frequency or consecutive days. Verified: zero matches for either concept in the validator.

## 3. What his current live plan actually does

Computed from the active week, not asserted:

| day | groups trained |
|---|---|
| Thu 03 | Back, Chest, Legs, Shoulders |
| Fri 04 | Back, Chest, Shoulders, Triceps |
| Sat 05 | Core |
| Sun 06 | Back, Core, Legs, Shoulders |

**Frequency:** Chest 2, Back 3, Legs 2, Shoulders 3, **Biceps 0**, **Triceps 1**, Core 2.

**Consecutive-day repeats — four of them:** Back, Chest and Shoulders are all trained
Thursday *and* Friday. Core on Saturday and Sunday.

So both proposed principles are violated by the plan currently running, and the generator
has no way to know. That is the argument for the feature in one table.

## 4. The finding that matters most: the two principles conflict in his week

This is the thing worth deciding before any code.

He has **three** training days in the active week (Thu, Fri, Sun). Thursday and Friday are
consecutive. For a group to be trained twice without consecutive days it must appear on
Sunday plus one of Thursday or Friday. Applied to all seven groups, **Sunday would have to
contain every group** — impossible in 60 minutes.

**With three training days, "every group twice a week" and "never the same group on
consecutive days" are mutually unsatisfiable.** Not awkward: impossible. Four to five
training days makes it feasible, and his stated availability is all seven days, so the
generator could use more — this week only used three because it was a mid-week replan.

There is a second way out, and I think it is the better one.

### Recommendation: tier the groups

Requiring two sessions a week for *biceps* and *triceps* as separate groups is the part
that does not survive contact with a 30-minute session. Arms are already worked by every
horizontal press and every pulldown; counting them as independent groups needing their own
twice-weekly slots is what forces fourteen group-slots into sixteen exercise slots.

| tier | groups | target |
|---|---|---|
| **Primary** | Chest, Back, Legs, Shoulders | **2× per week** |
| **Secondary** | Biceps, Triceps | **1× direct**, plus whatever the compounds give |
| **Core** | Core | **2×**, cheap in time and currently never logged |

That is satisfiable in three days and comfortable in four, and it keeps the part of his
request with the strongest support behind it.

### On the evidence for each principle, honestly

- **Twice a week per muscle group** is well supported. The meta-analytic work on training
  frequency finds two sessions a week beats one at matched weekly volume for hypertrophy.
  Worth stating as a strong default rather than a law.
- **Not the same group on consecutive days** is sound as a default but softer. The
  underlying variable is recovery — roughly 48 hours for a trained group — and
  high-frequency, low-per-session programmes deliberately break it. For his case, 30-minute
  sessions four days a week, it is the right default, and it should be a **warning** rather
  than a hard rejection.

## 5. The design: a principle is text plus a checker

The reason this works as a layer rather than more prompt prose is that a principle worth
having is usually *checkable*. "Train each group twice a week" is an assertion about a plan
that code can evaluate. "Bias conservative on anything loading the ankle" is not.

```ts
interface Principle {
  slug: string;
  title: string;          // shown in the UI
  statement: string;      // rendered into the prompt
  rationale: string;      // the why, shown with it
  tier: "hard" | "default" | "guideline";
  /** Evaluated against a generated plan, at generation time. */
  checkPlan?: (plan, ctx) => Finding[];
  /** Evaluated against what was actually performed, at review time. */
  checkActual?: (sessions, ctx) => Finding[];
}
```

**The two checker slots are the whole idea.** The same principle is checked against the
plan when it is built and against reality when the week ends, which is exactly what was
asked for — a guiding principle for design *and* for review — and it means a principle can
never be aspirational prose that nothing tests.

Principles live in **code**, not the database: they ship with the app, are versioned with
it, are unit-testable, and the checker belongs next to the text it enforces. What goes in
the database is the **parameters** — the frequency target, which groups are primary — so
the numbers are tunable per user without the principle itself being editable.

This is deliberately different from `coaching_rules`, which stays as it is: those are
*his*, learned from his own history, correctable and deletable. Universal principles are
not his to delete. Both get rendered to the prompt and both get shown; they are separated
by origin in the UI exactly as the prompt already separates them.

## 6. Where they are displayed

A principle shown with a verdict is guidance. A principle shown alone is a manifesto.

- **On `/plan`, beside the generated week.** Each principle with a pass or a miss *for this
  plan*, before it is committed. That turns the existing anonymous warning list into named
  principles, which is also the fix for warnings that currently read as bugs.
- **On `/review`, checked against what was done.** "Chest twice, legs once, biceps none" —
  the end-of-week review that was asked for.
- **On `/profile`, the full list with rationale,** alongside his twelve personal rules,
  which no screen currently shows at all.

## 7. What this subsumes

Two gaps already recorded in `FEEDBACK.md` are fixed by the same work:

- **The validator cannot read `coaching_rules`,** so it reports correct obedience to a rule
  as a progression mismatch. A principles layer that both the prompt and the validator read
  removes that by construction.
- **Warnings have no names.** `Rest on Sat has no compound lift` is a structural check
  firing on a rest day. Named principles with a tier let a rest day be exempt rather than
  mysteriously non-compliant.

## 8. Build order

1. `lib/coach/principles.ts` — the type, the set, and `checkPlan` for each. Pure and
   unit-tested, including the conflict case in §4.
2. Render the statements into the prompt, replacing the prose that currently carries them.
   One source for what the rules are.
3. `validatePlan` returns named principle findings instead of anonymous strings, and
   consults `coaching_rules` before flagging a progression mismatch.
4. `checkActual` plus the weekly view on `/review`.
5. Display on `/plan` and `/profile`.
6. Parameters in `profiles`: frequency target, primary groups.

Steps 1–3 are the substance. Steps 4–5 are presentation over work already done.

## 9. Open decisions

1. **Tiering, per §4.** Primary groups twice, arms once direct, or insist on seven groups
   twice and accept that it needs five training days. My recommendation is tiering.
2. **Sets per muscle group per week** is the natural companion metric — ten to twenty sets
   is the usual recommendation — and it is *not* the "total volume" metric he removed as
   meaningless. That was weight times reps across a session; this is a count of sets per
   group, which is directly actionable. Worth adding, but it is his call whether it earns
   screen space.
3. **Hard or soft.** My recommendation: no principle blocks a plan. They warn, and the
   model is told to answer them. A hard block on frequency would make a three-day week
   unplannable, which is worse than an imperfect plan.
