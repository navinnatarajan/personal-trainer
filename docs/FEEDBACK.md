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
