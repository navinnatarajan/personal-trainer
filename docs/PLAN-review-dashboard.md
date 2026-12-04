# Review dashboard — design spec

Written 2026-12-03, deliberately ahead of the build so the build is short. The reason the
page was deferred has expired: there are now 25 sessions, 230 sets, real durations and a
median session length, so it can be designed against actual numbers instead of imagined
ones.

Lives at `/review`. **`/` stays as Lift** — its job is getting from the gym doorway to the
first set without reading, and that is the app's best property. A dashboard is read weekly;
putting it in front of the first set spends a daily asset on a weekly need. The recap's
"Done" button and the tab bar are the two ways in.

---

## Three questions, and nothing else

The page answers exactly three. Anything that does not serve one of them is cut, because
the failure mode of a dashboard is becoming a wall of tiles nobody reads.

### 1. Am I getting stronger?

The only question that justifies the page. Answered by **earned increases over time**, not
by volume and not by estimated 1RM.

- A list of lifts whose working weight has moved, with the jump and when: *Incline Bench
  125 → 130, 20 Nov*. Earned increases are exactly what `lib/progression.ts` already
  computes, so this is a read of existing state rather than new maths.
- Lifts that have been held at the same weight for three or more sessions, as a separate
  short list. A stall is more actionable than a gain, and it is the thing the spreadsheet
  could never surface.
- Sparkline per anchor lift, top-set weight over time. Small, no axis labels, endpoint
  emphasised.

**Deliberately excluded:** total volume, which was removed once already as *"that metric
doesn't mean anything to a normal person"*, and estimated 1RM, which moves on rep changes
and reads as progress when nothing was earned.

### 2. Am I turning up?

Sessions per week against sessions planned, for the last eight weeks. A bar per week, two
values. Real data for the last eight weeks:

| week of | logged | notes |
|---|---|---|
| 30 Nov | 1 | illness through 2 Dec |
| 23 Nov | 1 | illness from 24 Nov |
| 16 Nov | 6 | the strong block |
| 9 Nov | 5 | |
| 2 Nov | 1 | attendance only, numbers lost |
| 26 Oct | 0 | |
| 19 Oct | 2 | first week back post-fracture |
| 12 Oct | 0 | fracture layoff |

That shape is the point: it makes the fracture, the return and the illness legible at a
glance, which no single number does. `attendance_only` sessions **count here** — they are
real attendance — and are drawn differently, because a bar that counts them identically to
a fully logged session would overstate what is known.

### 3. Are the plans honest?

Newly answerable, and the loop the original plan described and never closed: **actual
duration against budget.** Median is 32 min. Per-session actual against its budget, and
the median rest interval against prescribed rest — today's session rested 2m44s against a
prescribed 90s, which is the kind of finding that changes a plan rather than a mood.

If sessions systematically run long, the time budget is wrong or the rest is, and both are
fixable. This is the section most likely to change behaviour, and the one that could not
exist a week ago.

---

## What the page is not

- **Not a feed.** No per-session scroll; that is the recap's job.
- **No streaks.** Punishing an illness week is worse than saying nothing, and the honest
  reading of 23–30 Nov is "he was ill", not "he broke a streak".
- **No body weight trend yet.** One confirmed reading (190.0 lb, around 15 Nov) and it has
  not moved since 1 Sep. A trend line through one point is a lie. Add it when there are
  four readings.
- **No goals progress bar.** v-taper and fat loss are not measurable from what is logged,
  and inventing a percentage would be the worst kind of dashboard furniture.

## Build notes

- Everything comes from `assembleCoachContext` plus one grouped query for weekly counts.
  No new tables.
- `derive.ts` already computes `medianSessionMin` and `daysSinceLastSession`. Stalled lifts
  and the weekly histogram are the two new derivations, both pure and both unit-testable
  without the network.
- Respect `representative`: a flagged session appears in attendance and in the duration
  section, and is excluded from "am I getting stronger" so it cannot read as a regression.
- Four-week window for "am I getting stronger", eight for attendance. Strength needs the
  shorter window to be current; attendance needs the longer one to show shape.

## Open

Whether the page should also show the standing coaching rules — there are 12, they are
invisible in the app today, and he has asked to see them. It may belong on `/profile`
rather than here; it is listed in `FEEDBACK.md` either way.

---

# Addendum, 2026-12-04 — daily logging, nutrition, and strength by muscle group

Four additions requested: daily weight, manual calories and protein, physical activity
outside the gym, and strength grouped by muscle group with starred lifts and a silhouette.

Taking them in order of how confident I am, which is not the order they were asked in.

---

## 1. One thing to flag first: there is an active rule against this

`coaching_rules` holds this, seeded from the coaching-method doc and still active:

> **Do not build anything that depends on daily nutrition logging, and change a failed ask
> rather than repeating it.**
>
> *Rationale: one complete day of nutrition logged in roughly three months, raised in most
> check-ins with no behaviour change. Repeating a failed request is a coaching error, not
> athlete non-compliance.*

This is not a reason to refuse — it is his project and his call, and the rule was written
about *depending* on daily logging rather than offering it. But the evidence behind it is
strong enough that building daily calorie fields as the primary surface would be repeating
the exact ask that produced one day in three months.

**The rule also says what to do instead: change the ask.** So the recommendation below
keeps everything requested and changes the granularity, because there is a second piece of
evidence that makes the case on its own.

### The weight log already answered the question nutrition logging was meant to answer

Five readings, every one of them real:

| date | weight |
|---|---|
| 24 Aug | 189.5 lb |
| 1 Sep | 190.0 lb |
| 31 Oct | 190.0 lb |
| 24 Nov | 190.0 lb |
| 28 Nov | 190.0 lb |

**Flat for three and a half months**, against a stated goal of losing body fat. That is a
complete answer — intake is at maintenance — and it was obtained from five numbers and zero
calorie logs. Whatever the food diary would have said, the scale already said it.

### Recommendation

Build all three fields. Make **weight** the thing the app asks for, and make the other two
optional and coarse:

| | ask | why |
|---|---|---|
| **Weight** | one number, daily | Two seconds, and it is the signal that actually closes the loop. Highest value per tap in the whole app. |
| **Protein** | one tap: hit / close / missed, against a target | Counting grams is the ask that failed. A three-state tap is a different ask. A grams field sits behind it for anyone who wants it. |
| **Calories** | optional number, never prompted twice | Shown as a *target* every day, asked for never. The weight trend already reports whether it was right. |

**Hard design constraint, from the rule:** every nutrition panel on the dashboard must be
useful when it is empty. If the protein panel is blank for a week, the page must still
answer "am I getting stronger" and "is my weight moving" without a hole in it. A dashboard
that degrades into empty tiles is how this feature fails the second time.

---

## 2. Calorie targets by day type

Requested, and computable from the profile with no new input. Mifflin-St Jeor on his actual
stats — 86.2 kg, 190.5 cm, age 35, male — gives a BMR of **1882 kcal**:

| day type | multiplier | maintenance | suggested target |
|---|---|---|---|
| rest | 1.30 | ~2447 | 2200 |
| gym | 1.45 | ~2730 | 2600 |
| sport | 1.65 | ~3106 | 3000 |

Protein target at 1 g per lb of bodyweight: **190 g**, with 170 g as the floor worth
counting as a hit.

Across a typical week — two rest, four gym, one sport — the suggested targets run about
1,100 kcal under maintenance, roughly 0.3 lb a week. Slow on purpose: he is a novice
training for fat loss and muscle gain at once, and a steeper deficit costs the second goal.

**These are estimates and the page should say so.** A BMR formula has a real error bar per
person, and the honest calibration is the weight trend over three weeks, not the formula.
The targets are a starting point the scale then corrects.

The day type comes from what is logged, not from the plan: a planned gym day he skipped is
a rest day for this purpose.

---

## 3. Activity logging, and a side effect worth more than the feature

A new `activity_log` table: `date`, `kind` (sport / cardio / PT / walk / other), `name`,
`minutes`, `intensity`, `notes`.

**Not `sessions`.** That table carries progression semantics — `representative`,
`data_quality`, `planned_session_id`, `set_logs` — that mean nothing for a game of
basketball, and every existing consumer of it assumes sessions are lifting. Adding a `kind`
column would require a filter in each of them that none has today, and missing one would
silently corrupt progression or adherence. A separate table costs one join on the dashboard
and keeps the lifting spine clean.

**Not `user_activities` either.** That holds the recurring *schedule* — "Basketball, Tue,
hard" — not occurrences. Both are needed and they are different facts.

### The side effect

`user_activities` is empty, which is why the stored correction rule **"never schedule leg
press the day after PT"** has never been able to fire: the coach is told the rule and never
told which days PT falls on. Logging PT as an activity makes that rule operative for the
first time. The export confirmed one PT date and one cancellation; two Tuesdays is not a
schedule, and this is the input that replaces the guess.

That alone is worth more than the dashboard panel it feeds.

### On the Lift page

Answers the "rest day has nothing to do" problem directly: a rest day shows the weight
field and a one-tap "log something else" rather than the word *Rest* and no affordance.

---

## 4. Strength by muscle group

The strongest request of the four, and the data already proves the point before anything is
built:

| group | logged sets | top lift |
|---|---|---|
| Shoulders | 58 | Lateral Raise (31) |
| Back | 48 | Wide Grip Lat Pulldown (27) |
| Legs | 41 | Leg Press (20) |
| Chest | 37 | Incline Bench (27) |
| Biceps | 32 | Incline DB Curl (17) |
| Triceps | 20 | Tricep Extension (9) |
| **Core** | **0** | — |

**Core is zero.** It has appeared in generated plans — a plank was prescribed on 6 December
— and has never once been logged. Triceps sit at a third of shoulders. This is exactly the
imbalance the request is about, and it was invisible until the groups were counted.

### The metric per group

Not volume — it was removed once already and the objection stands. Per group:

- **The starred lift's working weight**, and when it last moved.
- **Days since the group was last trained.** Catches neglect, which total sets hides: a
  group can look well-served on a four-week count and not have been touched in two.
- **Earned increases in the last four weeks**, as a count.

### Starred lifts

He named four. `exercises.preference` already has an `anchor` value and currently only
Lateral Raise is set, so the mechanism exists and is simply unused:

| group | starred | sets |
|---|---|---|
| Chest | Incline Bench (BB) | 27 |
| Back | Wide Grip Lat Pulldown | 27 |
| Legs | Leg Press | 20 |
| Shoulders | Lateral Raise — *already an anchor* | 31 |
| Biceps | Incline DB Curl — *proposed* | 17 |
| Triceps | Tricep Extension (Machine) — *proposed* | 9 |
| Core | **none possible** | 0 |

Hack squat was offered as an alternative to leg press and is deliberately not starred: it
is in the not-cleared list for the ankle, so starring it would star a lift he cannot
currently do. Leg press carries the group until that changes.

The last three rows need his confirmation; the first four are his own list.

### The silhouette — yes, and this is not the thumbnail argument again

I argued against 37 exercise thumbnails yesterday. This is a different call for consistent
reasons:

- It is **one** hand-authored inline SVG with seven regions, not 37 licensed images.
- It **carries information**: region tint by days-since-trained makes "nothing for core,
  thin on triceps" readable at a glance, which is the thing a table of seven numbers does
  not do.
- It is the summary view the request actually asks for — the table is the drill-down.

A thumbnail told him what he already knew. The silhouette tells him something he could not
see.

---

## 5. Why this is the most valuable item: it feeds the coach

The closing point in the request is the real argument — *"which then pushes the focus from
the coaching and plan."* Right, and the mechanism already exists.

`lib/coach/derive.ts` has `findNeglectedSessions`, which detects sessions skipped wherever
they land and renders a line into the prompt. **`findNeglectedMuscleGroups` is the same
shape**: pure, unit-testable, and read by both the dashboard and the plan generator from
one derivation.

So the balance view is not only a thing to look at. "Core has zero logged sets across four
weeks despite being prescribed three times" becomes a fact in the context block, and the
next plan has to answer it. That closes the loop the request is reaching for, and it is the
reason to build this before the nutrition panels.

---

## Revised build order

1. **Daily weight** on the Lift page, and the weekly trend on the dashboard. One number,
   one table that already exists, highest value per tap.
2. **Strength by muscle group** — the derivation, then the table, then the silhouette.
   Includes `findNeglectedMuscleGroups` feeding the prompt, which is where the leverage is.
3. **Activity logging**, for the rest-day gap and for the PT days the leg-press rule needs.
4. **Protein as a three-state tap**, with the grams field behind it.
5. **Calorie targets shown**, entry optional and never prompted twice.

Three questions became five. That is at the edge of what a dashboard can hold, and if it
starts reading as a wall, nutrition is what comes off it — the weight trend does most of
that work on its own.

## Open

- Starred lifts for Biceps, Triceps — proposals above need confirming.
- Core has no startable lift because nothing has ever been logged. Worth deciding whether
  the silhouette shows it as "never trained" or as unknown; "never trained" is the truth
  and the more useful of the two.

---

# Addendum 2, 2026-12-04 — the bucket design, and build-versus-mock

## Buckets, in the unit the user thinks in

Yes/no was wrong for protein, for the reason given: against a 190 g target, 160 g is still
a good day and 100 g is not, and one boolean cannot say that. Percentages are also wrong,
because a button labelled "80%" makes the user work out 80% of 190 while holding a plate.

So: graded buckets, every label in grams or kcal, thresholds derived from the target so
they work for any user. Built and tested — `lib/nutrition/buckets.ts`.

**Protein — four buttons, target 190 g:**

| button | range |
|---|---|
| Hit it | 190 g or more |
| Solid | 150-189 g |
| Low | 115-149 g |
| Missed | under 115 g |

The thresholds are 100 / 80 / 60% of target, chosen so that his own judgement comes out
right: 160 g lands in Solid, 100 g lands in Missed. That is asserted directly as a test
rather than left as a coincidence.

**Calories — three buttons, because calories are directional in a way protein is not.**
More protein is fine; more calories is not. What matters is which side of the target the
day fell on, so the target sits in the middle with a 200 kcal tolerance:

| day | maintenance | target | under | about right | over |
|---|---|---|---|---|---|
| rest | 2450 | 2200 | below 2000 | 2000-2400 | above 2400 |
| gym | 2750 | 2600 | below 2400 | 2400-2800 | above 2800 |
| sport | 3100 | 3000 | below 2800 | 2800-3200 | above 3200 |

Three buttons rather than five: this is a daily tap, and a five-way choice on something
eyeballed is false precision plus an extra decision.

### One rule about storage

**A bucket is stored as a bucket.** The midpoint of a range is never persisted as though it
were a measurement. "Solid" does not become 170 g in the database, because a weekly average
built from fabricated midpoints would look precise and be fiction. The dashboard therefore
reports *"5 of 7 days at Solid or better"* rather than an average intake.

An exact grams/kcal field sits alongside for the days anyone wants to be precise, and only
that is ever a number. `proteinBucketFor` / `calorieBucketFor` classify a typed figure into
its bucket so the two surfaces agree.

### Incomplete profiles

`bmrKcal` returns null rather than substituting a population average. A number shown as
*your* maintenance has to be derived from you; a default dressed up as a personal figure is
the kind of thing that gets believed.

---

## Build or mock? Split it — the answer differs by half

Asked whether a design for review is cheaper than building it all. **Mostly yes, but not
uniformly**, and the split is clean:

| | approach | why |
|---|---|---|
| **Derivations** | build for real | Only verifiable in code against real data. A mockup would need invented numbers, and invented examples have been markedly less useful here than real ones. These also feed the prompt, so correctness matters more than appearance. |
| **The dashboard page** | mock first | Layout, panel order, the silhouette and the bucket buttons are subjective and iterate-heavy. Cheap to change in HTML, expensive once wired to five panels, a migration and interactive state. |
| **The logging taps** | build for real | Small, now fully specified, and carry no layout risk. The buckets above are already built and tested. |

The reason this is not simply "mock everything" is that the valuable half of this work is
the derivation — `findNeglectedMuscleGroups`, the weight trend, days-since-trained — and
none of it is throwaway regardless of how the page ends up looking. Mocking it would mean
writing invented numbers now and the real thing later.

The reason it is not "build everything" is the silhouette and the panel arrangement, which
are the parts most likely to need two or three passes and the parts where rework costs most
once they are wired.

### So, concretely

1. Build the derivations, with tests, and print their real output.
2. Produce **one static HTML mockup** at `docs/design/review.html`, populated from the live
   database by those derivations — the same approach as `docs/design/screens.html`, which
   worked because the numbers were real.
3. Review, iterate on the mockup, then wire the approved version.
4. Build the weight and bucket logging on the Lift page in parallel with step 2, since
   neither depends on the dashboard's layout.

Cost of the mockup step is low and the derivation work is kept either way. The thing being
bought is the right to change the layout three times for the price of editing HTML.

---

# Addendum 3, 2026-12-04 — the figures

A Shutterstock "muscle groups" search was shared as the reference for the body figures.

**Licensing, stated plainly because it decides the approach.** Stock anatomy art needs a
licence, and for an application with users that is a per-seat or extended licence rather
than the standard one. Redrawing a specific stock asset closely enough to avoid buying it
is also generally a licence violation rather than a clever workaround. So the figures are
original path data authored in that visual language, and if real illustration is wanted
later that is a purchase decision with a cost attached, not a build task.

**What changed to match the reference style:**

- **Front and back views.** Each tile is drawn from the side its muscles are actually
  visible from, which the first pass fudged by putting lats on a front view. Back + Arms is
  a back view showing traps, lats and the triceps horseshoe; Chest + Shoulders and Legs +
  Core are front views.
- **Separated muscle bellies with internal segmentation** rather than single blobs: the
  rectus abdominis is four stacked segments, quadriceps are three shapes per leg, pectorals
  fan from the sternum, deltoids are caps over the joint.
- **Unlit groups are drawn faintly** rather than omitted, so the figure reads as a body
  with one region highlighted instead of a floating shape.

It remains stylised, and should: the scorecard needs regions that light independently and
read correctly at 60 px wide. Medical accuracy would cost a great deal and buy nothing at
that size.

## Two bugs worth recording

**Computed geometry in relative path commands.** The first outline interpolated a computed
shoulder position into a relative `q` command, so a shoulder at x=78 became a *+78 offset*
and the torso rendered at x≈132 inside a 100-wide viewBox. Invisible, with no error
anywhere — SVG does not complain. The outline is absolute coordinates throughout now, and
a bounding-box check over every path in the generated file is part of verification: 28
paths, all inside the viewBox.

**Column severity taken from the freshest group.** The tile colour used the *minimum* days
since trained across its groups, so Legs + Core read as recently trained because legs were,
while core had never been logged at all — the right colour for the wrong reason. A column
exists to catch a third of the body being under-served, so its summary has to be its worst
member. It now reports the stalest group, and names any group never trained.

The result is the finding the whole section was built for, legible in one line each:

| column | sets / 4wk | |
|---|---|---|
| Back + Arms | 39 | stalest 14d |
| Chest + Shoulders | 33 | stalest 12d |
| **Legs + Core** | **9** | **Core never** |

## Open

The female figure differs from the male only in shoulder and hip width. That is a cheap
distinction and is flagged in the source as needing review by someone it represents before
the app has female users.

---

# Addendum 4, 2026-12-04 — logging belongs on Lift, not Review

Review asked what the "Hit it / Solid / Low / Missed" buttons were for on the dashboard,
and whether the card could look like the weight card. Both halves of that are right, and
the answer is not to make the buttons interactive here.

**Those buttons are a logging control, and the dashboard is a page you read.** They were in
the review mockup only because that is where the buckets were being designed — which made
them reference text with nothing attached, taking up the space of a real card. The
dashboard's job is to report what logging produced.

So the nutrition card now mirrors the weight card exactly: two headline figures against
their targets, one chart with both series, one verdict line. With no data it reads "—/190 g
protein, —/2600 kcal" with both target lines drawn and the note that the lines fill in as
you log.

**The buttons move to the Lift screen**, next to the session and the daily weight field,
which is the one place a daily tap belongs. `lib/nutrition/buckets.ts` is unchanged and
already tested; only its consumer moves.

This is a general principle worth keeping for the rest of the build: **Lift writes, Review
reads.** A control that creates data does not belong on a page whose job is to interpret
it. The dead CSS for the buttons was removed in the same pass rather than left behind.

---

# Addendum 5, 2026-12-04 — figures parked, scorecard folded

**The anatomical figures are dropped for now, by decision, to keep moving.** Three passes
at hand-authored SVG anatomy all read as cartoons. The third diagnosed the real cause —
a 60 px tile cannot hold the separation between muscle bellies that makes a chart read as
anatomy — and gave the drawing a full-width front-and-back pair, which helped and still was
not professional.

Dropping it costs little, which is why it was easy to park: the imbalance is entirely
legible from the numbers (39 sets, 33, 9 with core never trained) and the figure only made
it faster to see. The options if it comes back, in the order I would try them:

1. **Licence real artwork** and embed it. Cleanest result, costs money, needs an extended
   or per-seat licence for an app with users.
2. **Find an openly licensed muscle map** (CC or MIT) and verify its terms before use.
   Free, uncertain whether a good one exists.
3. **Do without**, which is where it now sits.

The paths are in git history rather than deleted.

## Two review points, both taken

**The starred-lifts section was redundant** once the group cards expand — it was the same
data one level up. Each group row inside a panel now carries its starred lift, the next
weight, and when the weight last moved, and the separate table is gone. One click to the
detail, one section less to scroll. It also puts the best finding where it belongs: the
Shoulders row reads *"Lateral Raise · moved 08-25"* next to 12 days since trained.

**One panel open at a time, and the tiles must not move.** A `details` element cannot do
this: its panel lives inside the element, so opening one pushes everything after it down,
and with the open tile spanning the full row the other two tiles move as well.

So the tiles are a fixed row of labels, the panels are a sibling container below, and three
hidden radio inputs drive which panel shows — the classic CSS tab pattern, no JavaScript,
keyboard accessible, with a visible focus ring. The tiles never move and the area below
swaps content in place.

One is checked by default: **the column in the worst state**, computed rather than hardcoded
to the first. That means the panel area always has content, so nothing can jump on first
interaction, and the thing needing attention is what you see first. Today that is Legs +
Core.

## A bug worth recording

The HTML comment explaining the radio pattern contained the word `details` wrapped in
backticks — inside a backtick template literal, which terminated the template and produced
two syntax errors twelve lines later with no obvious connection to the cause. Prose inside
a template literal cannot use backticks for code formatting.

---

# Addendum 6, 2026-12-04 — inputs and outcomes

Restructured on review into four sections under two bands, which is a better frame than
the three questions it replaces:

**Inputs — what you control**
1. Strength by muscle group
2. Consistency
3. Nutrition

**Outcomes — what those produce**
4. Weight and composition

The reason this is better than "am I seeing results" as a third section: it separates the
things he can act on from the things he can only watch, and it puts protein and calories
where they belong. They are behaviour outside the gym — an input — not a result. Weight and
body fat are the only genuine outcomes, and they move only because the three inputs moved.

Body fat gets its own card and currently reads "—, never measured... one reading,
2026-08-24". It is the more useful outcome than weight for a recomposition, since weight
can sit still while body fat moves — which is exactly what fifteen flat weeks against a
fat-loss goal might be hiding. It needs a repeatable method before the number means
anything, and the card says so rather than drawing a line through one point.

## Sample data, and the rule it bends

A reviewer asked for sample data so the nutrition component could be judged before any
exists. Fourteen days of illustrative protein and calorie figures are now drawn — and
**labelled**: dashed frame, an EXAMPLE chip, and its own card separate from the real
(empty) one above it.

The standing rule is that every number on this page comes from the database. Breaking it
silently would make the whole page untrustworthy, since a reader cannot tell which figures
to believe. Marking the exception keeps the rule intact.

The series is written out by hand rather than generated randomly, for two reasons: the
shape is deliberate — mostly near target, two clear protein misses, a weekend over on
calories — and a mockup whose numbers change on every regeneration cannot be compared
against the previous version during review.

The verdict line under it demonstrates the reporting rule from Addendum 2: *"11 of 14 days
at Solid or better on protein"*, a count of days in a band, never an average of fabricated
midpoints.

## Markup bug, twice now

Splicing a new section into the template left a stray `</section>` for the second time,
giving four openings against five closings. Both times the tag audit over the generated
file caught it and reading the code did not. The audit now also checks that no CSS class is
used without a rule and no rule defined without a use, which caught two dead blocks in the
same pass.
