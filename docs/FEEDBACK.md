# Feedback log

Observations from using the app, with what each turned out to mean. Kept separate from
`DECISIONS.md`: this is raw input and diagnosis, that is settled reasoning.

---

## 2026-11-23 — first production session

Seven items from signing in and generating a week on the deployed app.

### 1. Buttons do not read as buttons
The text blends into the background, so it is not obvious they are tappable.

**Diagnosis:** partly real, partly a side effect of the local build failing to download
fonts — but the secondary buttons genuinely are low-contrast outlines with muted text.
The primary Sage button is fine; everything else reads as a label.

### 2. The generating screen is dull
Wants a progress bar with quotes, and an animation — suggested a figure attempting a
powerlift, synced to progress.

**Diagnosis:** the progress bar and staged copy already exist; what is missing is
personality and motion. Worth noting the constraint: progress is driven by *elapsed time
against a measured ~70s average*, not by real completion, so any animation must not imply
precision the number does not have.

### 3. The stored context is stale, and there is no way to fix it
The coach still believes basketball happens on Tuesdays. That stopped being true after the
ankle fracture. Two asks: a way to run onboarding as a new user would see it, and a way to
paste in current context from a Claude conversation.

**Diagnosis — this is the most important item.** `user_activities` still holds
`Basketball [Tue] hard` and `Volleyball [Thu] hard`, and `durable_constraints` still says
*"no explosive movements/running for the next 1 month"* — written on 31 October, so now
expired. **There is no profile editing anywhere in the app.** Onboarding writes once and
nothing can change it afterwards, which guarantees the context goes stale and the coach
gets worse over time. This is the gap the consolidation loop was meant to close and it has
not been built.

### 4. No navigation to profile or other pages
Wants navigational cues even if greyed out.

**Diagnosis:** a tab bar landed the same day (Lift / Plan / Review), but there is no route
to a profile or settings at all — because no such page exists. Related to #3: the
navigation is missing because the destination is missing.

### 5. No way to sign out
**Diagnosis:** correct, and it is a regression. The `signOut` action exists and was wired
into the old placeholder home, which was replaced by the Lift screen without carrying it
over.

### 6. Plan review is one long scroll
Wants to tap into a specific day rather than scrolling the whole week.

**Diagnosis:** fair. Four sessions with every exercise and coaching note expanded is a
wall on a phone. The designs called for one day open and the rest collapsed; the built
version expands all of them.

### 7. The recommendation was wrong, and the week note is hard to read
Only three training days were scheduled. The user's actual availability is Wednesday,
Friday, Saturday and Sunday, with **Tuesday now being physiotherapy**.

**Diagnosis — two separate problems.**

*The data is wrong.* `day_preferences` holds Mon 30, Tue 30, Wed off, Thu 30, Fri 30,
Sat 60, Sun off — which is neither what the user wants now nor what they described. The
model scheduled Tue/Fri/Sat from that stale set. **The model was not given a chance to get
this right**, and no amount of prompt work fixes a wrong input. Same root cause as #3.

*The note is a wall of text.* The week note is a single long paragraph set at body size
with no breaks. It carries the reasoning that makes the plan feel considered, and it is
the thing most likely to go unread in that form.

---

## Themes

Three of the seven (#3, #4, #7) are the same gap wearing different clothes: **the profile
can be written once and never edited.** Everything downstream degrades from there —
activities that no longer happen, constraints that have expired, availability that is
simply wrong.

Two (#1, #6) are presentation: affordance and density.

One (#2) is delight.

One (#5) is a regression introduced by replacing the placeholder home.

---

## 2026-11-23 — resolutions

### Fixed

**#1 Buttons invisible — root cause was the palette, not styling.** `app/globals.css` still
held the original warm-paper tokens from the HTML tracker. Every component written since
the design moved to Ink/Sage used names that did not exist: `bone`, `muted`, `sage`,
`mist`, `clay`, `moss`. `bg-sage` resolving to nothing meant primary buttons had no
background at all — floating text rather than anything tappable.

Worse, the two palettes disagree about `ink`. In the old one it is the *text* colour,
which in dark mode is `#ECEDEF`, so `bg-ink` on the tab bar rendered near-white with
near-white labels. That was the invisible bottom bar. Confirmed in the deployed CSS before
fixing: `--ink:#ecedef`, no `#0c1014`, no sage, and `#f4f2ed` paper still present.

**#3, #4, #5 Profile could never be edited.** `/profile` now edits training days and
budgets, check-in day, sport and cardio, goals and order, split, and standing constraints.
Sign-out lives there — it had existed on the placeholder home and was lost when that became
the Lift screen, which was a regression rather than an omission. "Run setup again" clears
`onboarded_at` without deleting anything, so setup arrives pre-filled.

Context import does the larger job: paste anything written elsewhere and
`lib/coach/consolidate.ts` extracts what *changed* against the stored profile. It proposes
and never writes; each proposal carries a verbatim quote rather than an inference, and
ambiguity goes to an "unclear" list rather than becoming a confident guess. Verified on a
realistic paste: seven correct proposals in 15.6s for $0.035, including clearing the
expired ankle restriction and removing basketball, while correctly saying nothing about
volleyball, which had not changed.

**#6 Review was one long scroll.** Sessions are collapsible cards now, first day open.

**#7a The recommendation was built from stale data.** The plan was created at 23:33 and the
profile updated at 00:58 — the edits saved correctly, the plan simply predated them, and
the locking rule refused to rebuild. The rule was meant to stop rerolling until Thursday is
not leg day; it was never meant to trap a user with input they had already corrected. It
now protects *logged work*: a week with no logged sets rebuilds freely, one with logged
sets does not. The committed view surfaces the case when the profile changed after the plan
was built, since there was previously no way to know.

**#7b The week note was a wall.** Split into paragraphs on sentence boundaries, respecting
any breaks the model already wrote. Verified on a real 849-character note.

**Committed plans hid their exercises.** Not in the original list but found while fixing
#7: `planned_exercises` held 15 rows and neither Lift nor Plan displayed any of them. Both
collapsed to a session name and duration, which tells the user nothing they can act on.
Both now use the shared session card.

### Still open

**#2 The generating screen has no personality.** Progress bar and staged copy exist; quotes
and animation do not. The constraint stands: progress is elapsed time against a measured
average, not real completion, so an animation must not imply precision the number does not
have.

**Did the better data produce a better plan?** Unverified. The rebuild path shipped but was
not exercised — the real test of #7 is whether the recommendation improves now that the
input is correct, and that is the first thing to check next session.

---

## 2026-12-03 — "incline press (hammer) says no history, which is not right"

Reported while looking at Friday's prescription, which read `find it` for Incline Press
(Hammer).

**Diagnosis — half right, and the half that was wrong was a real bug.** There genuinely
are no logged sets for that machine: the `Workout Log` sheet has zero rows for it, so the
app was not inventing the gap. But the `Dashboard` sheet carries a baseline of 45 lb going
to 50, the importer stored it in `exercise_targets.baseline_weight`, `assemble.ts` loads
it, and `progression.ts` correctly returns `establish_baseline` with `nextWeight: 45`.

`prompts.ts` then threw it away. The `establish_baseline` branch rendered every
no-history exercise under one heading — *"prescribe reps only and no weight"* — and listed
only the name, dropping both `nextWeight` and `reason`. Two different situations were
collapsed into one:

- no logs **and** no baseline → genuinely unknown, correctly weightless
- no logs **but** a known baseline → a number we already have, discarded

**Blast radius was eight exercises, not one.** Hack Squat 200, Mag Grip Pulldown 120,
EZ Bar Curl 50, Preacher Curl 45, Incline Press (Hammer) 45, Straight Arm Pulldown 40,
Overhead Cable Extension 30, Cable Lateral Raise 10 — every one of them reached the model
as "no weight". Pull-Up and the core movements have no baseline anywhere and were
correctly weightless, which is why the `find it` next to it looked plausible.

**Fixed** by splitting the branch on `nextWeight > 0`: a seeded baseline is passed through
with its weight and reason, a genuinely unknown one stays weightless. Covered by
`lib/coach/prompts.integration.test.ts`, which asserts against the real assembled context
and was confirmed to fail on the old code before being accepted.

### Noticed while fixing it

`user_activities` is **empty**, so the correction rule *"never schedule leg press the day
after PT"* cannot be applied — the model is never told which days PT falls on. The rule is
stored and rendered into the prompt, but there is no data for it to act on. Not a
regression; a gap between a rule and its input.

### The same bug was in the validator, and two more remain

Fixing the prompt exposed that `validatePlan` conflated the identical two cases, so a
correct 45 lb prescription was reported as a violation. One bug, two consumers, and only
one of them was fixed first — the lesson being that `establish_baseline` meaning two
things is the actual defect, and every reader of it inherited the same mistake. Fixed the
same way, and the stored draft was re-validated in place rather than regenerated, so the
correction cost nothing.

Three warnings on the 2026-12-03 draft are still false positives, both from gaps worth
recording rather than patching under time pressure:

1. **The validator does not know the coaching rules.** `Tricep Pushdown (Flat Bar) earned
   52.5 lb but the plan says 45` fires because the model correctly obeyed the stored rule
   *"hold at 40-45 lb and progress by reps, never by load."* Progression and the rules
   layer can legitimately disagree, and when they do the rule wins — the validator needs
   to consult `coaching_rules` before flagging a progression mismatch, or it will keep
   reporting obedience as error.

2. **The schema cannot express a rest day.** `sessions[].exercises` is `.min(1)`, so a
   deliberate rest day cannot be emitted. The model satisfied the schema by inventing
   *"Plank — optional, one 30-second hold, or skip entirely"*, which then trips "has no
   compound lift" and "reserves no warmup time". The schema is forcing a lie. A rest day
   needs to be representable — an `is_rest` flag, or an empty exercise list — with the
   structural checks skipped for it.

Two warnings on that draft are **correct and should stay**: Leg Press earned 275 lb and
the plan prescribes 185 then 225. That is a deliberate override after ten weeks off a
fractured ankle, reasoned in the week note. A warning is the right outcome — it is exactly
the case a human should look at before committing.

---

## 2026-12-03 — the Sep–Dec chat export, and the history the app did not have

Navin added `Latest workout log from Sep to Dec/` — a CSV/JSON export of 1 Sep to 3 Dec
with a `confidence` column, and a README that is unusually honest about where its own data
is weak.

**The headline is that the database was wrong about him, and a plan had already been built
on it.** The app's history ended at 21 September. I had stated that as fact — "your last
logged set was 21 September" — and generated a full-body re-entry around a supposed
ten-week fracture layoff: leg press 185 lb, cable row 102.5 lb, incline bench held at 125.

He had trained through November. Leg press 270 x 12 x 3 on 19 November. Cable row 120.
Wide grip pulldown 140. Incline bench 125 x 8/8/8/8 on 20 November, which *earns* 130. The
real gap was eleven days of respiratory illness, not ten weeks of fracture. The claim was
true of the database and false of the user, which is the more dangerous kind of wrong
because every layer below it behaves correctly.

### What was imported, and what deliberately was not

| | sessions | sets |
|---|---|---|
| already present (workbook) | 11 | 155 |
| imported from the export | 14 | 75 |
| **total** | **25** | **230** |

The export's September rows are `partial` — the session is known, the numbers are not
recoverable. The workbook already holds real per-set data for those same seven dates, so
**the export is worse than what we had for September** and those dates are skipped rather
than merged. The 27 `snapshot` rows dated 6 Sep are pre-fracture peaks, not a session, and
are not sets.

`unconfirmed` is excluded: 2 Dec is a prescription with no recap, and importing it would
invent a session that may not have happened. 11 Sep's walk-jog is cardio logged at 0 lb.

Eight dates are real events but not training sessions — basketball, the fracture, PT, two
rest days, the illness, the cancelled PT. Importing a rest day as a session would corrupt
every frequency and adherence number. They are left out, and an events table is the
honest home for them.

### Three schema changes the data forced

**`sessions.data_quality` and `sessions.source`.** The export contains sessions that
genuinely happened whose numbers are gone. Those belong in attendance and must never reach
progression — and until now they were indistinguishable from an app session that recorded
nothing, which is an *abandoned* session, a different fact. Three of the imported sessions
are `attendance_only`.

**`set_logs.reps` is now `numeric(4,1)`.** The source contains `120 x 9.5` and says the
resolution is deliberate. A `smallint` forced a choice between rounding up — which
fabricates clearing the top of a rep range, earning a weight increase that was not earned —
and rounding down, which was safe here by luck rather than design. Verified: 9.5 stores,
volume 1140.00, Epley 158.00.

**`sessions.reported_duration_min`.** The export carries 13 real session durations.
`derive.ts` reports a median session length to the coach, computed from `active_ms`, which
is generated from in-app clock times — so it had been **null for the entire life of the
app**, in a product whose every plan is built around a time budget. It now reads 34 min.
The in-app clock still wins wherever it exists; a measured duration beats a remembered one.

### A crash the fractional reps introduced, caught before it fired

`inferTargetReps` reconstructs a rep target for history with no prescription, as
`String(Math.max(...reps))`. With fractional reps now storable, a best set of 9.5 yields
`"9.5"`, and `parseRepRange` **throws** on it — taking down plan generation entirely.
Confirmed by calling it directly rather than reasoning about the regex.

It did not fire only because 22 Nov's best cable row set was a 10. Rounding is now **up**,
and the direction matters twice: it keeps the string an integer, and it stops a half rep
clearing the range it defined. Rounding down would let a lone 9.5 infer a target of 9,
satisfy it, and earn an increase.

### Still open

**PT days are still unknown.** `user_activities` is empty, and the export confirms exactly
one PT date (17 Nov, a Tuesday) plus one cancelled (1 Dec, also a Tuesday). The constraint
says PT runs about twice a week. Two Tuesdays is not a schedule, and the rule it feeds —
*never program leg press the day after PT* — causes real harm if the guessed day is wrong.
Not inferred. This is the one input the coach needs and cannot derive.

**2 Dec is unresolved.** The export has it as prescribed-only. If that session happened,
it is a real session missing from the record.

### 2 Dec resolved — confirmed, but as attendance only

Navin confirmed on 3 Dec that the 2 Dec session happened. Recorded as a completed session
with `data_quality = attendance_only` and no set rows.

The distinction matters and is the reason the column exists. The export's 2 Dec rows are
the **prescription** — pulldown 125 x3, fly/press 85 x3, leg press 220 x2, tricep 65 x2,
lateral 17.5 x2 — with no recap. Several are *below* his earned numbers: 220 against 275 on
leg press, 125 against 140 on pulldown. Writing them as `set_logs` would have had
progression read a regression and deload him off weights he never reported performing.
"The session happened" and "these were the weights" are separate claims, and only the first
one is confirmed.

Converts to training data if he recalls the real numbers.

---

## 2026-12-03 (evening) — the first real gym session

"Successful run." 6 sets logged, 29.5 min against a 30 min budget, so the clock and the
pause/resume lifecycle worked. Two functional problems, both reported, both now fixed.

### 1. The prescription was a placeholder, not a value

*"the prefilled numbers dont get selected when i hit the check box - i need to manually
type in the wt and reps again."*

**Diagnosis — exactly right, and a textbook bug.** Each set input rendered the target as
its `placeholder` while its `value` stayed `""`:

```tsx
value={d?.weight ?? ""}                        // empty for every unlogged set
placeholder={String(exercise.targetWeight)}    // looks identical, is not data
```

`drafts` was seeded only from sets *already logged*, so a fresh set had no entry. Ticking
it hit the `!d?.weight` guard and failed with "Enter a weight before ticking the set" — so
the only way through was retyping the number already on screen, weight and reps, once per
set, one-handed. A placeholder styled to look like data is a lie about what will be
submitted.

Drafts now seed from the prescription as real values, with logged sets overwriting them.
The rep parse is anchored to a **leading** integer, which is load-bearing: `target_reps` is
free text — "10 per set", but also "stop 2 short of failure" — and a loose search for the
first digit reads the latter as a two-rep target. Wrong, and plausible enough to ship.

The parse is a fallback at read time rather than seeded state, because exercises can now
appear mid-session and an effect that noticed new props and wrote drafts for them would be
exactly the render/setState cascade this screen was rewritten to remove.

### 2. No way to change the session once it started

*"today i wanted to hit my inclined bicep curls too since i had done lat pull down
yesterday, and i did incline bench instead of the incline hammer."*

Both are ordinary training decisions, and the logger could express neither. Added
`session_exercise_changes` plus three RPCs: a swap is one `removed` row and one `added` row
linked by `replaces_exercise_id`, and the logger renders (planned + added) − removed.

It persists rather than living in client state because gym wifi drops and phones lock, and
a swap lost on reload leaves the prescribed exercise sitting there as undone work. It is
also the signal the learning loop needs — "he swapped the Hammer incline for the barbell
three weeks running" is a coaching rule proposal, and an exercise with no sets is ambiguous
today between skipped, swapped, and not yet reached.

The picker shows the weight and reps progression would prescribe plus its reason, taken
from `assembleCoachContext` rather than a second implementation. A picker offering only
names would move the remembering back onto the user, which is the friction the product
exists to remove.

Four refusals, each verified firing against the harness: removing an exercise with logged
sets, swapping an exercise for itself, editing a finished session, and touching another
user's session.

### The data problem this already caused

Today's session logged **115 × 10/10/8 against Incline Press (Hammer)**, which is
prescribed at 45 and whose only baseline is 45. He reports having done barbell incline
bench instead. With no swap available, the barbell work was recorded against the Hammer
row — so progression will now read Hammer incline as a 115 lb lift and prescribe 120 next
time.

**Not corrected automatically.** 115 is also his old barbell incline working weight from
the August workbook, which makes barbell the likely reading, but "likely" is not good
enough to rewrite logged sets against a different exercise. Needs his confirmation.

Also unlogged: the lat pulldown and leg press were prescribed and not recorded, and the
bicep curls he says he did are absent entirely — there was no way to add them.

### Deferred by request

*"The rest were more UI so we can get to those later."*

---

## 2026-12-03 (late) — logger v2

Built everything in `PLAN-logger-v2.md` except the dashboard, which he asked to hold.
Drag-to-reorder and exercise thumbnails were both dropped on his agreement.

### An unrepresentative session must not *lower* the reference, not "be ignored"

The first implementation excluded a flagged session from progression entirely. Verified
against live data, that was wrong in both directions on the very session that motivated it.

3 December contained a 115 lb bench against 125 earned eleven days earlier — a real
deload. It also contained curls at 20 lb for 10/10/10 against a previous 10/8/8 at the
*same* 20 lb — not light at all, and a genuine progression. Ignoring the session restored
the bench to 130 and silently threw the curl increase away, dropping it from 22.5 back to
20.

So the rule is weight-aware: an unrepresentative session is still used when the weight it
used is at least that of the last representative session for that lift. At that point it
is not a deload *for that exercise*, whatever it was for the session. Both outcomes now
verified live — bench 130, curl 22.5.

This is why the flag is per-session rather than per-exercise: a per-exercise flag asks for
a judgement on every lift and would not get answered, and the weight comparison recovers
the granularity for free.

### Rest cue: scheduled on the audio clock, not a timer

The first version polled the deadline in an effect and called `setState` on expiry, which
the linter correctly rejected as a cascade. The replacement is better than the thing it
replaced: the cue is scheduled on the `AudioContext` at an absolute time the moment the
rest begins.

That matters beyond tidiness. A phone locks during almost every rest, and browsers throttle
or suspend background timers — a `setTimeout` beep arrives late or not at all, exactly when
the cue is most needed. WebAudio start times are sample-accurate and rendered on the audio
thread, so the beep lands on time with the screen off. No polling, no state to clear.

**The iOS trap, which is the whole risk in the feature:** audio will not play from a
context that was not created during a user gesture, and a beep on a suspended context is
dropped silently — no error, no sound. `unlockAudio()` therefore runs synchronously inside
the Start tap, before any `await`. Moving it after the await would put it outside the
gesture and mute every cue for the session.

### Accordion instead of reorder

Only the exercise in hand is expanded; the rest are one-line rows with a `2/3` progress
count. Which one is open is derived at render from the first with work left, so finishing
an exercise moves the open card along without an effect writing state; an explicit tap
pins it.

This was proposed as the answer to *both* the density complaint and the reorder request, on
the grounds that they are the same complaint. "Do this next" persists in
`session_exercise_order` — a separate table rather than a third enum value, because
`alter type ... add value` interacts badly with the `--single-transaction` the harness uses,
and that experiment has already been run once.

`planned_exercises.sort_order` is never rewritten. It is the coach's intent and the
baseline the learning loop compares against.

### Volume is gone from the recap

Not in the reported list, but found while rebuilding it: the recap still showed total
volume, which he removed once already as *"that metric doesn't mean anything to a normal
person."* Replaced with lifts touched against lifts planned, which says whether the session
was the one that was planned.

### Tone

Two voices, professional and sassy. The sassy prompt carries hard limits — never alter a
number to make a line land, never mock an injury, drop the edge entirely when the news is
genuinely bad — because the voice is the only thing that should be changing.

Rendered into the **volatile** context block. Verified that `renderContext` output goes to
`messages` while `cache_control` sits on the `system` blocks, so tone cannot invalidate the
shared prompt cache.

### Spoken recap

`SpeechSynthesis`: free, offline, no key, no per-session cost, robotic voice. Scoped to the
recap rather than running commentary. The facts are computed from the session rather than
generated, so the voice cannot invent a lift that was not done, and it reports "hit the
target on every set" rather than "earned an increase" — the increase is progression's
decision and restating it here would be a second copy of the rule.

### Still open

Item 7, the dashboard. Design spec in `PLAN-review-dashboard.md`.

## A derivation nothing renders is indistinguishable from one never written

**2026-12-05** — `findNeglectedMuscleGroups` was built, tested, and had no call site in the
prompt. `checkActual` was implemented on every principle and nothing on `/review` called it.
Both passed CI the whole time. In each case the tested unit was real and the feature did not
exist, and nothing in the test suite could tell the difference.

What found them was rendering the actual prompt against the live database and reading it,
which is the same technique that caught four structural bugs in the mockups. Writing the
derivation is not the deliverable; the deliverable is the rendered output, and it has to be
looked at.

## Silence is not proof a check ran

**2026-12-05** — `checkActual` produced no consecutive-day findings on real history. That
was correct — no two training days shared a muscle group — but "clean" and "not wired" look
identical from outside, and the only reason it could be trusted was a test added afterwards
proving the check fires on back-to-back days sharing a group. A passing negative result needs
a matching positive one, or it is not a result.

## The type checker found a bug the test would have confirmed

**2026-12-05** — Moving `performedSessionGroups` out of `app/review/page.tsx` into
`lib/lift/review.ts` for testability immediately surfaced that history dates are `Date`
objects, where the inline version's `String(date).slice(0, 10)` yields `"Mon Dec 07"` —
which compares and sorts as garbage without ever throwing. A test written against the inline
version would have passed, because it would have used string dates.

The lesson generalises past this bug: code in a page file is unexercised by the type checker's
callers and by tests alike, so logic worth getting right does not belong in one.
