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

---

# Addendum, 2026-12-05 — sessions per week drives the split

Adopted as the guideline, with the arithmetic verified rather than taken on trust:

| days | split | each muscle | notes |
|---|---|---|---|
| 3 | **Full body** | **3×** | Great minimum, easy to recover from |
| 4 | **Upper/Lower** | **2×** | The most common recommendation for recomp |
| 5 | U/L + PPL hybrid | 2× (arms 3×) | More room for volume |
| 6 | PPL ×2 | 2× (arms 4×) | High time commitment, fatigue harder to manage |

Arms exceeding the target in PPL is a known property rather than an error: they are worked
by every push day and every pull day. Worth saying so on screen so it does not read as a
miscount.

## This resolves the conflict in §4

Three days of **full body** gives each muscle **three** sessions a week, which clears the
twice-weekly target comfortably. The conflict I found was not between the two principles —
it was between those principles and running an **upper/lower** split on three days. The
split is the variable, and keying it to sessions per week is the fix.

So §4's tiering recommendation becomes **optional rather than necessary**. It is still the
right call for arms specifically, but it is no longer load-bearing.

## A second dimension the table does not cover: spacing

How many days matters; *which* days matters too.

| days chosen | gaps | full body on all of them |
|---|---|---|
| Mon / Wed / Fri | 2, 2 | fine |
| **Thu / Fri / Sun** (his live week) | **1**, 2 | **repeats a group on one consecutive pair** |
| Fri / Sat / Sun | 1, 1 | repeats a group on two consecutive pairs |

Full body three times a week only satisfies "no same group on consecutive days" if the days
are spread. His current week is Thursday, Friday, Sunday — Thursday and Friday are adjacent,
so full body on both would train every group two days running.

This is not a contradiction of the table, which assumes evenly spread days as the normal
case. It is a second callout: **"three days works best spread out — Mon/Wed/Fri rather than
Fri/Sat/Sun"**, and when the chosen days are adjacent, a push/pull/legs rotation is actually
the better fit despite the lower frequency, because it never repeats a group.

## The gap: the app stores availability, not intent

The table is indexed on **sessions per week**. The app has no such field. It stores
`day_preferences.can_train` per day, and his are **all seven set to available** — so a
recommendation keyed on availability would say "PPL twice a week", which is not remotely
what he does. He trains three or four times.

Availability is an upper bound. Intent is the number the table needs, and it does not exist.

**Add `profiles.sessions_per_week`,** asked at the moment the split is chosen — which is
exactly where its purpose is obvious, and it makes the split question meaningful instead of
abstract. The flow becomes:

> How many days a week do you want to train? → **4**
> Recommended: **Upper/Lower** — each muscle twice, the usual recommendation for recomp.
> [ Use this ] [ Choose a different split ]

Availability stays as it is and keeps doing its job: which days are possible, and how long
each one has.

## His current state

`split_preference` is **`coach_decides`**, so there is no conflict to flag today — the model
picks, and keying that choice to sessions per week makes its decision better rather than
overriding him. The callout matters the moment he picks a specific split.

## The callout, and overriding it

Three places, same source:

1. **Onboarding and `/profile`,** beside the split picker: the recommendation for the number
   of sessions chosen, and a warning when the selected split conflicts — *"Upper/Lower on
   three days gives each muscle 1.5 sessions a week. Full body would give three."*
2. **In the prompt**, so the generator knows the recommendation and the user's choice, and
   is told to follow the choice while noting in the week note where it costs them something.
3. **On `/plan`**, as one of the named principle findings against the generated week.

**Always overridable, never blocked.** If he wants upper/lower on three days he gets
upper/lower on three days, with one line saying what it costs. A guideline that refuses is a
rule, and this is explicitly not that: *"these can be guidelines, and call outs and the user
can over ride if they really want to."*

And the degenerate case he named is handled by construction: if availability is wide and
sessions per week is high, every split satisfies the frequency target, so the callout simply
does not fire. The advice appears only where the choice actually costs something.

## Revised build order

1. `lib/coach/splits.ts` — the table as data, `recommendSplit(sessionsPerWeek)`,
   `splitAdvice(chosen, sessionsPerWeek, chosenDays)` returning the conflict callout and the
   spacing callout. Pure, unit-tested, including each row of the table and the adjacent-days
   case.
2. `profiles.sessions_per_week`, with the onboarding and profile question beside the split.
3. The callout rendered in both places.
4. Then the principles layer from §5 onwards, which now has the split recommendation as one
   of its principles rather than a separate concern.

---

# Addendum 2, 2026-12-05 — duration is the third input, and it binds first

The point is correct: three days at thirty minutes is not enough for full body. Here is the
arithmetic rather than the assertion.

## Weekly set capacity

Derived from the app's own session-size rule, already in `COACH_SYSTEM` — about four
exercises in thirty minutes, six in sixty, warmup inside the budget — at the house default
of three sets each.

The target the principles imply: ten to twenty sets per muscle group per week is the usual
hypertrophy range, so four primary groups at the low end needs **40 sets a week** before
arms or core get anything. Call 58 comfortable.

| plan | capacity | verdict |
|---|---|---|
| **3 × 30** | **36** | **below the floor** |
| 3 × 45 | 45 | meets the floor |
| 3 × 60 | 54 | meets the floor |
| 4 × 30 | 48 | meets the floor |
| 4 (30/30/60/60) | 60 | comfortable |
| 5 (30×3 / 60×2) | 72 | comfortable |
| 6 (30×4 / 60×2) | 84 | comfortable |

**Three thirty-minute sessions produce 36 sets a week against a floor of 40.** Not close —
short before arms and core are considered at all. So the table needs duration as a third
input, and the fix is exactly as described: full body with fewer exercises, plus a
recommendation to add a day or lengthen a session.

## Which days, not just how many

His weekday budget is 30 minutes and his weekend is 60, so the *choice* of days changes
capacity as much as the count does:

| sessions | best mix from his availability | capacity | verdict |
|---|---|---|---|
| 2 | Sat, Sun | 36 | below floor |
| 3 | **Mon, Sat, Sun** | **48** | meets floor |
| 4 | Mon, Tue, Sat, Sun | 60 | comfortable |
| 5 | Mon, Tue, Wed, Sat, Sun | 72 | comfortable |

Three sessions is viable for him — but only by using the weekend. Mon/Wed/Fri at thirty
minutes each is 36 and below the floor; Mon/Sat/Sun is 48 and clears it. Same number of
sessions, a third more work.

That interacts with the spacing finding from the previous addendum: Mon/Sat/Sun has Saturday
and Sunday adjacent, so full body on both repeats every group on consecutive days. The
advice has to weigh capacity against spacing rather than optimise one.

## What I got wrong on the way here, and what it means for the design

My first pass multiplied capacity by a made-up "groups per session" factor, and the second
replaced it with explicit session templates. Both produced confident per-group numbers, and
the second pinned shoulders at six sets in every scenario — which is an artefact of the
template I invented, not a property of the training.

**Per-group allocation cannot be predicted from days and duration.** It depends on which
exercises get chosen, and that is the model's decision each week. Capacity is derivable;
allocation is not.

That is not a dead end, it is the right division of labour, and it lines up exactly with the
two-checker design:

| stage | what is known | what it can say |
|---|---|---|
| **Before a plan exists** | days, durations, split | capacity against the floor — *"36 sets, you need 40"* |
| **When a plan exists** (`checkPlan`) | every prescribed exercise | real per-group counts, frequency, consecutive days |
| **After the week** (`checkActual`) | what was performed | the same checks against reality |

So the guideline advises on capacity, the validator checks allocation, and the review checks
what happened. No stage guesses what the next one will decide.

## The advice, with the numbers in it

When capacity is below the floor, say the shortfall and both routes out of it, costed:

> **36 sets a week. Four muscle groups at the minimum needs 40.**
> Full body is still the right split for three days — it will just run four exercises
> rather than six.
> Add a fourth day → 48. Or move one session to the weekend → 48. Or extend two
> weekdays to 45 minutes → 42.

Three properties worth keeping: it names the shortfall rather than saying "not enough", it
offers both of the fixes he asked for — frequency and duration — and it still produces a
plan. A guideline that blocks is a rule.

## Revised build order

1. `lib/coach/splits.ts` — the days-to-split table, plus `weeklyCapacity(dayBudgets)` and
   `capacityAdvice(...)` returning the shortfall and the costed fixes. Pure and tested,
   including 3×30 landing below the floor and Mon/Sat/Sun clearing it.
2. `profiles.sessions_per_week`, asked beside the split.
3. Callouts in onboarding, `/profile`, and the prompt.
4. The principles layer, with `checkPlan` doing allocation and frequency — the things
   capacity deliberately does not try to predict.

## Open question added

The session-size rule (four exercises in thirty minutes) and three sets per exercise are
both currently assumptions baked into the prompt. Capacity numbers inherit them. If a
thirty-minute session can really hold five exercises at a brisk pace, every figure above
shifts up by 20 percent. Worth checking against his actual sessions: the logger now records
real rest intervals, and **his are running 134 to 246 seconds against a prescribed 90**,
which suggests the opposite — that four exercises in thirty minutes is already optimistic.

---

# Built, 2026-12-05

Everything in sections 5 through 8 is implemented, with one design correction found while
building.

## What shipped

**`lib/coach/splits.ts`** — the days-to-split table as data, `weeklyCapacity` derived from
the session-size rule the prompt has always stated, and three advice functions. 27 tests,
covering every row of the table, the capacity figures this plan was argued from, both
routes out of a shortfall costed, and the Sunday-into-Monday adjacency a naive date
difference misses.

**`lib/coach/principles.ts`** — five principles, each with the checkers described in §5.
Verified against the live plan, which it reads exactly as computed by hand: *Back, Chest,
Shoulders trained on both Thu and Fri, which are consecutive*, and *Biceps gets no direct
work this week*. Findings carry the slug of the principle that produced them.

**`renderPrinciples()` into the prompt**, replacing the prose that carried these rules, so
the statement the model reads is the string the validator enforces. The prompt also states
this week's recommendation and, where the chosen split costs something, instructs the model
to build what was asked for and explain the cost in the week note.

**Migration 0020, `profiles.sessions_per_week`.** Nullable rather than defaulted, since a
default of four is indistinguishable from an answer. Asked immediately above the split in
both onboarding and `/profile` — the moment its purpose is obvious. Set to 4 for him; the
prompt now reads *"He intends 4 sessions a week. At 4 sessions the usual split is Upper /
Lower"* rather than counting seven available days and recommending PPL.

**`components/split-advice.tsx`**, shown beside the picker in both places, with the
recommendation, the cost of the chosen split, the capacity shortfall and the spacing
warning — and a line saying these are guidelines, not limits.

## Two blocking errors turned into advice

Onboarding *refused* push/pull/legs under three training days and upper/lower under two.
Those are poor pairings, not impossible ones, and refusing them made the guideline a rule.
Both are now callouts and the choice goes through, per the request: *"these can be
guidelines, and call outs and the user can over ride if they really want to."*

## The recorded validator bug is fixed

A progression mismatch on an exercise named by one of his own rules is now reported as the
override it is, quoting the rule, rather than as a fault. `Tricep Pushdown earned 52.5 lb
but the plan says 45` became *"progression says 52.5 lb, the plan says 45 — overridden by
your own rule, 'Hold Tricep Pushdown (Flat Bar) at 40-45 lb… progress it by reps, never by
load'"*. Reporting obedience as an error teaches a reader to ignore the warnings.

## A bug I introduced yesterday, found by the new checks

Starring one lift per muscle group so the dashboard had something to show used
`preference = 'anchor'`. That is a **planner constraint** meaning "must appear at least
twice a week", designed for one or two lifts — and the validator duly reported four of the
six as unmet, because **six anchors is twelve required appearances out of about sixteen
exercise slots.**

Two different ideas wearing one flag. The five extras are reverted to `favourite`, Lateral
Raise stays the sole anchor — it is his v-taper lift and the documented motivating case —
and the dashboard now derives its representative lift from whichever lift in the group has
been trained most. The logs answer that better than a manual mark, and it self-maintains.

## Still open

- **Sets per muscle group per week** as a displayed metric. Distinct from the total volume
  he removed as meaningless; his call whether it earns screen space.
- **Tiering**, which his table made optional rather than necessary. Implemented as
  primary-four-twice and arms-once, which is the tiering, so this is settled in practice
  unless he wants all seven groups held to twice.
