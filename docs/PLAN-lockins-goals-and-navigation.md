# Three questions: the Plan tab, lock-in periods, and whether this works for women

**2026-12-06.** Analysis and recommendations. Nothing here is built yet. Each section
leads with the recommendation, then the evidence, then the strongest argument against.

---

## 1. The Plan tab — fold it into Lift, keep the workflow

**Recommendation: drop Plan as a tab. Keep every one of its states as a flow launched
from Lift. Move the week note to Lift before doing anything else.**

The read that Plan is redundant is half right, and the wrong half is the important one.
`app/plan/plan-screen.tsx` has five states, not one:

| State | What it does | Duplicated by Lift? |
|---|---|---|
| `CheckIn` | Pre-generation. "Your check-in day is Sunday", generate button | No |
| `Generating` | Progress while the model runs (~70s) | No |
| `Failed` | The error, with a retry | No |
| `Review` | Draft plan: commit, regenerate with a correction, swap, add | No |
| `Committed` | The live week: headline, week note, session cards | **Yes, mostly** |

Only `Committed` overlaps, and even it is not a clean duplicate: **Lift never renders the
week note.** Verified — `week_note` appears nowhere in `app/page.tsx`,
`components/lift-week.tsx` or `lib/lift/week.ts`. The one paragraph explaining *why* this
week looks the way it does, which has been called the best part of the whole system, is
reachable only from the tab that feels redundant.

So the redundancy argument does not conclude "Plan is pointless." It concludes "Lift is
missing the week note, and once it has it, Plan's last read-only state has no reason to
exist."

**What to do, in order:**

1. **Week note onto Lift**, collapsed under the hero card. Cheap, independently worth it.
2. **Delete the `Committed` state.** Once the note is on Lift there is nothing left in it
   but a second copy of the session list.
3. **`/plan` becomes a flow, not a tab** — reached from Lift's check-in row, which already
   exists and already appears only on or after the check-in day. The four remaining states
   are a wizard: you enter it once a week, finish, and leave.
4. **Fourth tab slot goes to the lock-in** (section 2), which needs a permanent home more
   than a weekly wizard does.

**Strongest argument against:** a committed plan is a thing people want to re-read
end-to-end — all four sessions at once, not one card at a time — and Lift's one-detail-card
design deliberately cannot show that. If that turns out to matter, the answer is a
"see the whole week" link from Lift into a read-only route, not a tab. Worth waiting for
the complaint rather than pre-building it.

---

## 2. Lock-in periods — build it, but as a budget, not a streak

**Recommendation: build lock-ins. Week-aligned, as the instinct said. Track progress as
sessions banked against pace, and do not add streaks.**

### The baseline is the problem, not the history

Real numbers, 24 Aug – 4 Dec 2026, 28 completed sessions over 15 calendar weeks:

```
08-24  ■■■      10-19  ■■
08-31  ■■■■■    10-26
09-07  ■        11-02  ■
09-14  ■        11-09  ■■■■■
09-21  ■        11-16  ■■■■■
09-28           11-23  ■
10-05           11-30  ■■■
10-12
```

One 30-day gap (21 Sep → 21 Oct), one 11-day gap, four weeks at zero — 26% of the record.

The number that matters:

| Window | Sessions/week |
|---|---|
| Last 4 weeks | **3.50** |
| Last 8 weeks | 2.12 |
| All 15 weeks | **1.87** ← what `/review` compares against today |

`deriveConsistency` walks from the first session ever to this Monday and reports
`lifetimeRate` as the yardstick. So the app currently measures a 3.5/week period against a
1.87 baseline built mostly from an injury. That is not demotivating in the obvious
direction — almost any week reads as "holding" — it is worse than that: **the baseline is
uninformative in both directions, and the week-by-week chart shows the dead zone forever.**

A lock-in fixes exactly this and nothing else: it moves the start of the window. That is
why it is worth building, and it is also why the gamification layer is optional
decoration on top of a window change.

### Why a budget and not a streak

A streak punishes precisely what already happened. Tested against the real weeks at a
3/week commitment:

| Model | Result over the real 15 weeks |
|---|---|
| Weekly streak | Longest streak ever **2 weeks**; reset to zero **3 times**; 4 zero-weeks each of which resets it |
| Session budget | One number that absorbs a bad week and can be recovered |

A streak would have shown 0 for most of the record and would have broken on the first week
of the injury — maximum discouragement at the exact moment of least control. A budget
("39 sessions in 13 weeks; you have 11; you are 2 ahead of pace") survives a bad week,
and it is *actionable* — it changes whether you train Saturday. A streak only tells you
something you already know.

Honest counter-evidence: a budget run across the injury is bleak too — it reaches −19 and
never recovers. That is the argument for the window reset being the real feature, not the
mechanic.

### Why weeks, not days

- The commitment is already expressed per week — `profiles.sessions_per_week`, migration
  0020. A day-to-day window has no natural denominator.
- A mid-week start makes week 1 a partial week that always looks like a failure.
- Monday alignment makes every week comparable, which is the whole point of the chart.
- **90 days is 12.86 weeks.** Store 13 weeks; display "13 weeks — about 90 days". Offer
  8 / 13 / 26 weeks, labelled with the day count people think in.

### Shape

A new table, not a change to existing ones:

```
lock_ins   user_id, name, starts_on (a Monday), weeks,
           sessions_per_week (the commitment, copied at creation, not read live),
           status ('active' | 'completed' | 'abandoned'), created_at
```

- `starts_on` must be a Monday — enforce it, do not round silently.
- Copy `sessions_per_week` in rather than reading the profile, so changing availability
  mid-period does not retroactively rewrite what was committed to.
- One active lock-in at a time, enforced by a partial unique index.
- **Baselines and progression are untouched.** They read `set_logs` across all history, as
  now. The lock-in scopes the *review window only* — which is what was asked for, and is
  also the only safe version: scoping progression to a lock-in would throw away the working
  weights and re-establish every baseline from scratch.
- `week_plans.week_number` stays a global counter. It is the "how far I've come from day
  one" spine, and it should not be renumbered.

`deriveConsistency` already takes its start from the first session; it needs one parameter
to start from the lock-in's Monday instead, plus a real denominator from the commitment
rather than `null`. That is a small change on top of code that exists and is tested.

### What not to build

Badges, levels, points, or anything with a leaderboard — four users, three of them
friends, and the comparison is discouraging by construction when one has been training for
years and another is in week two. **Lifetime remains visible** as a second view, which the
ask was explicit about: "looking at how much I have come from day 1 is also good to have."

---

## 3. Would this work for a woman? Not yet — and the blocker is not the goals

**Recommendation: fix the exercise library first. It blocks user number two of any sex.
Then add emphasis goals for everyone rather than a women's goal list.**

### The blocker nobody asked about

**There is no code path that gives a new user an exercise library.** Verified four ways:

- No `insert` into `exercises` anywhere in `app/` or `lib/` — every reference is a select
  or a preference update.
- No `insert into exercises` in any migration.
- The signup trigger `handle_new_user()` creates a `profiles` row and nothing else.
- All 37 exercise rows in production belong to one `user_id`; there is one profile.

They exist because `scripts/classify-exercises.mjs` and the spreadsheet import created
them, once, for one person.

What that does to a second user, measured by rendering the real prompt against a context
with `programmable: []`:

```
## Exercises you may use
Use these names exactly — they are database keys. Each is marked C (compound), A
(accessory) or CORE. Order every session compounds first, core last.

## Training principles
```

The library block is **empty**. The model is told to use these names exactly and given
none. `validatePlan` then rejects whatever it invents:

```
"Hip Thrust (BB)" in Lower is not an available exercise.
```

This is a hard blocker, it has nothing to do with sex, and it sits underneath the entire
question. A seed library is the fix: a global starter set, copied per user at onboarding,
or a shared library with per-user preferences layered on.

### The library has no glute work, and no Glutes group

The live library, by group — 37 exercises:

| Group | Count | Movements |
|---|---|---|
| Legs | 6 | Hack Squat, Leg Press, Leg Extension, Leg Curl, Calf Raise (Seated), Romanian Deadlift (DB) |
| Back | 5 | |
| Chest | 5 | |
| Shoulders | 6 | |
| Biceps / Triceps / Core | 15 | |

Absent entirely: hip thrust, glute bridge, hip abduction, lunge, split squat, step-up,
kickback, good morning. Four of the six leg movements are knee-dominant machines. The one
hip hinge is a dumbbell RDL.

So "grow your glutes" is not a goal this app can currently deliver *whatever* the goal list
says — the movements do not exist. And because `muscle_group` is free text with no Glutes
value, a hip thrust added today would file under Legs, and the Review screen would show
Legs — a woman tracking glute growth would have no way to see it.

### The taxonomy is hardcoded to a male-default physique

```ts
export const PRIMARY_GROUPS = ["Chest", "Back", "Legs", "Shoulders"] as const;
export const CAPACITY_FLOOR = PRIMARY_GROUPS.length * MIN_SETS_PER_GROUP; // 40
```

And the principle the model reads, verbatim: *"Chest, back, legs and shoulders should each
be trained at least twice in the week. Arms and core need at least once directly."*

Glutes is in neither tier. Consequences, all verified by rendering the prompt with Glutes
added as a group: the frequency principle will never check it, `checkActual` on `/review`
will never report it, and the capacity floor budgets no sets for it. The word "Glutes"
appeared **twice in the entire prompt** — both times in the library listing, never once in
anything that shapes or checks the plan.

### Reframe the goals: outcome vs emphasis, not men vs women

The thinking-out-loud list was *build muscle, lose fat, body recomp, v-taper (men), toned
(women)*. The better cut is not by sex:

| Kind | Goals | Sex-specific? |
|---|---|---|
| **Outcome** | build muscle, lose body fat, build strength, build endurance | No. Physiology is the same. |
| **Emphasis** | v-taper, glute focus, (arms, upper body…) | No — a region, not a sex. |

`v_taper` is already an emphasis goal; it just happens to be the only one, and it is a
male-coded region. **Glute focus is its exact mirror.** Both change exercise selection and
allocation, which is what makes them real goals rather than labels.

Two consequences:

1. **Do not gender the goal list.** Women want v-tapers and men want glutes. Showing
   "toned" only to women would be both patronising and less useful than the goals already
   there.
2. **"Toned" should not be a goal at all.** It is not a training variable — mechanically it
   is "build muscle + lose body fat", which the app already expresses as two goals in
   priority order. Adding it creates a synonym, and the coach would receive ambiguity
   rather than information. The test for any new goal: *does the plan come out different?*
   If two labels produce the same plan, they are one goal with a wording problem.

   The wording problem is real, though, and worth solving in the label — "Build muscle /
   size and visible definition" reads as a bodybuilding goal. That is a copy fix, not a
   schema change.

Same test applied to "body recomp": it is the existing pair `build_muscle` +
`lose_body_fat`, and the system prompt *already* has a rule for exactly that combination
("say once in the week note that strength will climb slowly"). It does not need to be a
goal; it needs the onboarding copy to say that picking both is a normal, supported choice.

So the goal work is genuinely cheap — a migration adding `glute_focus` to the
`training_goal` enum, a label in two files, and one paragraph in `COACH_SYSTEM` beside the
v-taper paragraph. An hour, maybe two. **It is the smallest of the three pieces, and doing
it without the other two would produce a goal the app cannot act on.**

### Also verified, and fine

- `bmrKcal` applies Mifflin-St Jeor correctly, with the −161 female constant, and returns
  null rather than guessing when height, birth year or sex is missing.
- `proteinTargetG` is bodyweight-derived, so it generalises without change.
- The library block in the prompt is data-driven and rendered a new `Glutes` group
  correctly as soon as one existed.

### What has not been tested, honestly

No plan has been generated for a female profile end to end — doing it now would prove only
that a library with no glute movements produces a plan with no glute movements. The test
worth running is after the seed library exists. And whether "toned", "glute focus" or
something else is the right *word* is a question for the women who would use this, not one
I can settle by reasoning.

---

## Recommended order

1. **Seed library for new users.** Blocks user two of any sex. Everything in section 3
   depends on it.
2. **Week note onto Lift**, then delete Plan's `Committed` state. Small, and it unblocks
   the tab slot.
3. **Lock-ins**, taking the freed tab.
4. **`Glutes` group + glute movements + `glute_focus` goal.** Cheap once (1) is done.
5. **Plan becomes a flow**, launched from Lift's check-in row.
