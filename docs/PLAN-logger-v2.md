# Session logger v2 — plan and recommendations

Written 2026-12-03, after the first real gym session. Covers the ordering question, the
eight follow-up items, and one correctness problem found while answering the first.

---

## 1. Does exercise order matter to the coach?

**Yes, and your own data proves it with numbers.** Three sessions of incline bench at the
same weight, nine days apart, verified in the imported history:

| Date | Result | Position in session |
|---|---|---|
| 13 Nov | 125 × 8/8/8/7 | benched first |
| 16 Nov | 125 × 8/8/**7/7** | after three sets of 250 lb leg press |
| 20 Nov | 125 × 8/8/8/**8** | benched first and fresh |

Same weight, same athlete, same movement. The only variable that moved was what came
before it, and it cost two reps. A progression model that reads 16 Nov as a strength
decline would deload you for being tired. So the conclusion is right.

**But the premise needs correcting on one point: we already capture performed order, and
more precisely than a reorder control would.** `set_logs.logged_at` is a per-set
timestamp. Today's session, reconstructed from it alone:

```
+ 0m00s  Incline Bench (BB)  set 1   115 × 10
+ 3m24s  Incline Bench (BB)  set 2   115 × 10
+ 5m27s  Incline Bench (BB)  set 3   115 × 8
+ 9m21s  Incline DB Curl     set 1   20 × 10
+11m21s  Incline DB Curl     set 2   20 × 10
+14m21s  Incline DB Curl     set 3   20 × 10
```

That is exact performed order, including interleaving, without anyone dragging anything.
It also gives real rest intervals for free: 3m24s and 2m03s against a prescribed 90s.

**The actual gap is that the coach is never told.** Verified: `ExerciseSession` in
`lib/types.ts` carries `exerciseId`, `date`, `targetReps` and `sets` — no position. And
nothing in `lib/coach/assemble.ts` or `lib/coach/prompts.ts` reads `logged_at` at all. The
data has been collected and discarded.

One caveat: `logged_at` only means "when it was performed" for sessions logged in the app.
For the imported history it is the import timestamp, so ordering data starts accumulating
from today, not retroactively.

### Recommendation

Three things, in descending value:

1. **Send performed order and inter-set rest to the coach.** Add `position` (the set's
   rank within its session) to `ExerciseSession`, derive it from `logged_at`, and render it
   in the prompt alongside the numbers. Small, self-contained, and it closes the loop the
   original plan described but never built: *"your 30-minute sessions are averaging 41
   minutes — rest is running 2× the plan."*
2. **Stop an unrepresentative session becoming the progression reference** — see §3, which
   is the same problem your question points at, arriving from a different direction.
3. **Reorder in the UI** — worth doing, but as navigation rather than data capture. See §2.

---

## 2. Reorder: recommend against drag-and-drop

You asked for hold-to-select and drag. **I would not build that, and I would build
something that solves the same problem better.**

Against touch drag:

- Drag-versus-scroll inside a scrolling list is the most bug-prone interaction on mobile.
  Distinguishing "holding to drag" from "starting to scroll" is a timing heuristic, and it
  gets it wrong often enough to be noticed.
- It is roughly 150 lines of pointer-event handling with no library, and the failure mode
  is an accidental reorder with chalky hands mid-set.
- It solves only navigation. The order the coach needs comes from `logged_at` either way.

Instead: **collapse the exercise list into an accordion** — only the exercise you are
working on is expanded, the rest are one-line rows showing name, sets and weight. Tap to
expand. Add an explicit **"Do this next"** control on any collapsed row, which moves it to
the top of the undone work.

This is better because:

- It solves **item 2 as well** (page is text-heavy). The density problem and the navigation
  problem are the same problem: four fully expanded cards with coaching notes is a wall,
  and finding the one you want means scrolling past three you don't.
- One tap, large target, no gesture to misread.
- Position is a number, so it persists in `session_exercise_changes.sort_order` — the
  column already exists.

**Your call.** If you would rather have the drag, say so and I will build it; the
reasoning above is a recommendation, not a refusal.

---

## 3. A correctness problem found while answering

Your question is about fatigue confounding a number. The same mechanism bites harder from
a different angle, and it hit **today**.

`lib/progression.ts` takes the **most recent** session for a lift as the reference,
unconditionally. Today you did incline bench at 115 × 10/10/8 — deliberately light, coming
back from illness. You earned **130** on 20 November. Progression now says:

```
Incline Bench (BB)   add_reps  ->  115 lb
  "10/10/8 at 115 lb against a target of 10. Stay at 115 lb until every set reaches 10."
```

A deliberate deload has become the new working weight, costing 15 lb. It will do this
every time you train light while ill, train in a crowded gym, or train a lift late in a
session when it was meant to be first.

### Recommendation

Mark the session, not the lift. Add `sessions.representative boolean default true`, set it
false for a session the user flags as a deliberately easy one, and have progression select
the most recent **representative** session as its reference while still showing the light
session in history.

Rejected alternative: inferring it automatically from a weight drop. That cannot
distinguish a deload from a genuine regression, and guessing wrong in the regression
direction means loading a weight he cannot lift.

This is a correctness issue rather than a cosmetic one, which is why it is ranked above
most of §4.

---

## 4. The eight items

| # | Item | Verdict | Effort |
|---|---|---|---|
| 1 | Timer bar does not pop | Build, as a progress bar | S |
| 2 | Too much text | Build, via the accordion in §2 | M |
| 3 | Tone options | Build two, not four | M |
| 4 | Audio session readout | Build with browser TTS | M |
| 5 | Rest-timer beep / voice | **Build first** | S |
| 6 | No way home from recap | Build, trivial | XS |
| 7 | Dashboard | Build as `/review`, not as `/` | L |
| 8 | Exercise thumbnails | **Recommend not building** | — |

### 1. Timer bar

Currently `bg-surface-2/95` with the time in `text-bone` — both a half-step from the page
background, which is why it disappears. Rather than just saturating it, **make it a
progress bar**: a `sage` fill advancing toward the time budget, turning `clay` past it.
That fixes the contrast and adds the one number the bar is missing — how much of the budget
is left — instead of only being louder.

### 5. Rest-timer cue — do this first

Best value-per-hour in the list. The timer already stores a deadline rather than a
countdown, so the cue is a scheduled beep at a known time.

Two technical notes that decide whether this works:

- **iOS requires a user gesture to unlock audio.** The `AudioContext` must be created and
  resumed inside the Start tap, or the first beep is silently dropped. This is the whole
  risk in the item.
- A WebAudio oscillator beep is a few lines and needs no asset. A spoken "let's go" uses
  the same `SpeechSynthesis` path as item 4, so build the beep now and let the voice ride
  on the tone work.

### 3. Tone options

Ship **professional** and **sassy**; leave the two gym-bro variants until you have used the
first two. Four voices is four prompt variants to read and judge, and you will not form an
opinion on the fourth before tiring of choosing.

Implementation note that matters for cost: tone must go in the **volatile** context block,
not the cached system prefix. The system prompt and exercise library are cache breakpoints;
putting a per-user tone in front of them gives every tone its own cache entry and
invalidates everything after it.

### 4. Audio readout

`SpeechSynthesis` — free, offline, no API call, no cost. The voice is robotic; that is the
honest trade for zero infrastructure. If it grates, generated TTS audio is a later upgrade
and the interface does not change.

Scope it to the **recap**, not a running commentary. A summary read once when you finish is
useful; narration during a session is noise.

### 6. Home from the recap

Verified: the recap screen renders no link out at all. One `Link`.

### 7. Dashboard

Here I want to push back on the shape, not the need.

`/` is currently the Lift page, and its header comment states the rationale: *"One job: get
from standing in the gym doorway to the first set without reading... saying that plainly
beats a dashboard full of empty tiles."* That is still right, and it is the thing the app
is best at. Putting a dashboard between you and the first set would spend the app's best
property on a screen you read once a week.

**Build the dashboard as `/review`, and keep `/` as Lift.** Item 6 then closes the loop:
finishing a session lands you on the recap, which offers "See the week" into `/review`.

The reason `/review` was deferred has now expired. The comment says it answers questions
needing months of data, and designing against imagined numbers is bad. There are now **25
sessions and 230 sets**, real session durations, and a median of 32 minutes. It can be
designed against actual numbers.

First version should answer three questions and no more: *am I getting stronger* (earned
increases over time), *am I turning up* (sessions per week against planned), *are the plans
honest* (actual duration against budget — newly possible). Volume stays out; you removed it
once already as not actionable.

### 8. Thumbnails — recommend not building

You said you were not keen and wanted to see it first. I agree with the instinct:

- 37 exercises need 37 images that are correctly licensed, visually consistent, and show
  the right machine variant. Getting "Incline Press (Hammer)" distinguishable from
  "Incline Bench (BB)" in a 40px thumbnail is a real illustration brief, not a stock
  lookup.
- They would be decorative. You know what these lifts are; the image carries no
  information you lack.
- The complaint underneath is density, and §2 fixes that by removing text rather than
  adding pictures beside it.

**Cheaper alternative if you want visual texture:** a muscle-group colour accent on each
block, using the palette you already have. It is free, it carries information, and it makes
the list scannable by body part. I would try that before commissioning artwork.

---

## 5. Recommended sequence

1. **Tonight, small and all friction you hit today:** rest cue (5), timer progress bar (1),
   home from recap (6).
2. **Next:** accordion and density (2), with "do this next" ordering (§2).
3. **Then, correctness:** performed order to the coach (§1.1), representative-session flag
   (§3).
4. **Then:** tone (3), followed by audio readout (4), which depends on it.
5. **Its own phase:** the `/review` dashboard (7).
6. **Not building:** thumbnails (8), unless the colour accent proves insufficient.

Steps 1 and 2 are what make the logger pleasant. Step 3 is what makes it correct. Putting
3 before 2 would be defensible; putting 5 before either would not.

## 6. Open decisions

1. **Drag versus accordion plus "do this next".** My recommendation is the latter, for the
   reasons in §2. This is the one choice that changes what gets built.
2. Which second tone — I assumed sassy, as the two you listed first.

---

# Lift screen, re-mockup — 2026-12-04

`docs/design/lift.html`, generated from the live database by `npm run mockup:lift`.
Answers four complaints: the page is scrolling text and not sleek; it should say which day
is what muscle group or theme and why; tapping a day should open the workout; and it must be
possible to do Friday's session on Thursday.

## What changed

**The week in one row, not a scroll.** Seven chips across the top — day, date, a coloured
pip for a training day, green once done, today outlined. The whole week is legible without
moving, which is most of the "scrolling text" complaint.

**Theme first, reasoning second, and they were already in the data.** The model writes
session names like *"Full Body — return from illness"*. The half before the dash is the
theme and goes in the heading; the half after is reasoning and belongs in a line below.
Splitting on the dash turns one long name into a hierarchy for free.

**Muscle groups as chips with counts**, derived from `exercises.muscle_group` on the
prescription — *Legs 3 · Shoulders 2 · Back 1 · Core 1* — colour-coded, so what a day
trains reads before any text does.

**One line per day until tapped.** Each day is a `details` row; expanding shows the
exercises with a group-coloured bar, sets, reps, rest and weight. No JavaScript.

## The rigid flow had a cause in the schema

`start_session` copied `planned_sessions.date` onto the session row, so training Friday's
prescription on Thursday recorded a **Friday** session. Everything downstream inherits
that: attendance lands on the wrong day, days-since-trained is wrong, and performed order
within the week is wrong.

The two facts were already separate in the schema and simply conflated here —
`planned_session_id` says what was trained, `date` says when, and `planned_session_id` has
been nullable since 0001 precisely because unplanned visits happen. `start_session` now
records the user's local today, read from `profiles.timezone` rather than `current_date`,
which is UTC and would file a late-evening session tomorrow.

Verified against the harness: a session scheduled for 11 December, started on the 4th,
records the 4th.

So **"Do this today"** on any day's panel is now a one-tap action rather than a feature
needing a schema decision, and the panel says what it does: the prescription stays as
written and the session records when it was actually done.

## Open

- The rest-day branch cannot be seen in today's snapshot, because today is a training day.
  Worth regenerating on a Saturday before building it.
- A session already completed shows "See the recap" rather than a start action, which is
  the fix for finishing a workout and being offered to start it again.

## Review round 1 on the Lift mockup

**Split the week into groups.** A flat "rest of the week" made the reader do the sorting,
and it hid a third case: a training day already past with nothing logged looked identical
to one still to come. Three groups now — **Up next**, **Missed — still doable today**, and
**Done this week** — each hidden when empty.

Up next leads rather than Done, because this screen's job is getting from the doorway to
the first set; history sits last. The missed group is the one most worth acting on, and now
that a session records the day it was actually done, acting on it is a single tap.

### A bug reading the output caught, that reading the code did not

The week strip walked seven days from `starts_on` and labelled them Mon to Sun from a fixed
array, assuming a plan always begins on a Monday. This plan does not — it is the mid-week
replan and starts on a Thursday — so the strip labelled 3 December as "Mon" and outlined
the wrong cell as today. Every weekday on the screen was wrong by three days.

Weekdays are now derived from each date, and the strip spans the plan's own range, so a
partial week shows four cells rather than seven with three blanks. Verified by checking
each label against the real calendar weekday: Thu 03, Fri 04, Sat 05, Sun 06, today Fri 04.

This is the second mockup bug of the same shape — fabricated structure that looked
plausible — and both times the generated file caught what the source did not. It is the
argument for generating mockups from real data rather than writing them.

## Review round 2 on the Lift mockup

**"What happens when I click one of these days?"** Nothing, which was a fair catch — the
strip was decoration. The day rows are no longer `details` elements, because a `details`
cannot be opened from elsewhere on the page. One hidden radio per training day, with both
the strip chip and the row header as labels for it, so either opens that day. Still no
JavaScript; `:has()` does the selection.

**Check-in indicator and CTA.** `profiles.checkin_dow` is 7, so Sunday carries a clay ring
in the strip — a ring rather than another colour, so it reads as a different *kind* of
thing from a training day rather than a fourth training state. Below the strip sits a row
reading *"Check in Sun · 2 days away · builds week 15"*.

It is deliberately quiet until it is actually due: the pill says "Remind me" at two days
out and becomes "Start check-in" on the day or once overdue, when the heading also changes
to say how many days late it is. A call to action that shouts two days early is one you
learn to ignore, which is exactly how the nutrition ask failed — and that failure is a
stored coaching rule, so repeating the shape of it here would be a mistake the app has
already been told about.

This is the right home for it: Lift is the screen the app opens on, the check-in is what
produces next week's plan, and nothing anywhere reminded anyone it was due.

**Header renamed to "Coach's advice"** — his own words from the parallel thread, which beat
the alternatives I was weighing.

**A layout bug found in the same pass.** The strip was a fixed seven-column grid, but this
plan is a four-day mid-week replan, so the cells were squeezed into the left four-sevenths
of the screen. Columns now match the days the plan actually covers.

## Review round 3 — two questions, and a control removed

**"What does Remind me do?"** Nothing, and he was right to ask. There is no mail service,
no scheduler and no service worker, so a web app cannot notify anyone — the pill was a
label over a void. That is the same objection he raised about the nutrition buttons on the
dashboard, and shipping it here would be the identical mistake with a different word on it.

So the pill is gone until the day it is due. Before then the row is information and looks
like information: dimmer border, no pointer affordance. On the day, or once overdue, the
button appears and has somewhere real to go, since `/plan` already generates the week.

A real reminder is separate work, and the order I would take it:

1. **An `.ics` download.** No backend, works on desktop and phone, and the calendar handles
   the reminder natively. It also connects to the add-to-calendar idea already on the list,
   and to `day_preferences.usual_time`, which exists for exactly that purpose.
2. **Email**, which needs a service plus a scheduler to fire at the right hour.
3. **Web push**, which does work in browsers — including iOS Safari — but needs a service
   worker, a permission prompt, a server holding the subscription, and on iOS the site
   installed to the home screen. Most moving parts for a four-user app.

**"Should the top bar be a different colour?"** My recommendation: no, and the generic
advice an earlier reply gave does not apply here — it talked about tinting over white, logos
and nav links, none of which this screen has.

Three specific reasons:

- **It is not a navigation bar.** It is two mono labels, a name and a week number.
  Colouring it would make it look like chrome that does something, when it does nothing.
- **The page already spends its boldness once.** The sage hero is the single saturated
  element and the thing the eye should land on. A coloured bar above it becomes a second
  focal point competing with the content, which is how a page starts feeling busy without
  anything being added.
- **Navigation lives at the bottom** on this app, in the tab bar. That is where chrome
  belongs on a phone, and it is already there.

If the top needs more identity, the check-in row immediately below already introduces clay
as a second accent and earns it by carrying information. That is the place to put colour.

## Review round 4 — why Monday and Tuesday would not open

Asked whether Monday and Tuesday were inert because a new plan had started on Wednesday.
Close, but not the reason, and the real answer is more interesting.

| day | prescribed | logged | was tappable |
|---|---|---|---|
| Mon 30 Nov | no | no | no |
| Tue 1 Dec | no | no | no |
| Wed 2 Dec | **no** | **yes** | yes |
| Thu–Sun | yes | Thu, Fri | yes |

The plan starts **Thursday**, not Wednesday. Wednesday opened because a *session* exists on
it, not because the plan covers it. Monday and Tuesday had neither — nothing prescribed,
nothing logged — so there was nothing to show.

**But the question is the finding.** A chip that does nothing when pressed reads as broken,
not as empty: an empty day has to be able to say it is empty, which it cannot do if it
refuses to open. Every day now opens, and a free day's card says whether anything was
planned, notes that a session can still be added if it was trained anyway, and offers the
two things that belong there — log a session, log sport or a walk.

That also answers an older request directly: *a rest day should still have something to
log.* A free day is now where an unplanned session or an activity goes.

### Two bugs found while fixing it

**Today's chip had a radio and no card.** Today renders as the hero at the top, in full, so
there was no day card for it — pressing its own chip would have selected a radio that
opened nothing. Exactly the bug being fixed, one row higher. Today's chip is now a marker
rather than a control, carrying `aria-current`, which is what it already looked like.
Verified: six radios, six cards, nothing orphaned either way.

**Nothing was open by default,** so the page landed with every day collapsed. It now opens
on the next day with real training on it — deliberately skipping a rest day, since opening
the page on "Rest" gives the reader nothing to act on. Today that is Sunday, Leg Press at
275.

## Deferred by request

- Reminders in any form. Picked up in a later version; the `.ics` route is the recommended
  starting point when it is.
- A coloured top-bar variant. Offered and not generated, which was called out fairly, and
  then dropped.

## Review round 5 — one detail card, not two

**"When I click on the days, the hero card doesn't update — shouldn't it?"** It should, and
the fact that it did not was a design flaw rather than a missing wire.

The screen had **two detail surfaces at once**: a hero pinned to today, and day rows that
expanded in place further down. Selecting Sunday expanded Sunday while the hero still
showed Friday, so the page presented two different days as though both were current. That
is confusing in exactly the way described, and no amount of polish fixes it while both
exist.

So the hero *is* the selection. One card below the strip, driven by the chips, starting on
today. It renders sage when the selected day is today and as a bordered surface card
otherwise — today keeps its prominence without being a special case the rest of the
interface has to work around.

The week lists below became navigation: one line each, no inline expansion, and tapping a
row moves the same card. Today is in the lists now too, since the hero no longer belongs to
it specifically.

Four card shapes, all now visible in one snapshot:

| day | card |
|---|---|
| Mon 30 | *Nothing scheduled* — past, nothing planned or logged |
| Wed 02 | *Gym - session 1 back* — a session the plan never prescribed |
| Fri 04 | *Upper* — today, sage, done in 42 min |
| Sat 05 | *Rest day* — dashed border, no exercise list |
| Sun 06 | *Lower + Back Width* — upcoming, with "Do this today" |

**A happy side effect:** the rest-day card can finally be seen without waiting for
Saturday. It was previously a branch that only rendered when the snapshot happened to be
generated on a rest day, which is why it sat unreviewed for four rounds.

### Verification

Four sets checked against each other rather than eyeballed: seven radios, seven cards,
seven rows, seven chips, and nothing orphaned in any direction. That check exists because
an earlier round shipped a chip whose radio had no card behind it.

Dead CSS from the restructure removed in the same pass — the old rest-day hero, the row
body text, and an unused button variant.
