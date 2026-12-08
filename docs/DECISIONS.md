# Decisions

One entry per non-obvious call, with the reasoning. Newest last.

---

### Port the existing HTML tracker rather than redesign the logging UI
**2026-09-27** — `Personal Trainer/Navin_Week1_Tracker.html` is already well-tuned for use
mid-workout: big tap targets, pre-filled weights, per-exercise rest timers, superset
pairing. It has been used for real sessions. Redesigning it would risk losing properties
that were learned the hard way. The `PLAN` array in that file is treated as the week-plan
schema, not as a starting sketch.

### Progressive overload is computed in code, not decided by the model
**2026-09-27** — The double-progression rule ("hit the top of the rep range on *every*
working set, then add the smallest increment") is a deterministic rule, not a judgment
call. Encoding it in `lib/progression.ts` makes it unit-testable and impossible for the
model to silently get wrong. Claude is given the computed result as fact and does the part
only it can do: exercise selection, fitting sessions into time budgets, and writing
coaching notes that reference real history.

### Session timing gets an explicit start/stop instead of being inferred
**2026-09-27** — The HTML tracker inferred duration from set ticks
(`Navin_Week1_Tracker.html:569-570`): start was the first set ticked, end was overwritten
on every subsequent tick. So a "22 min session" really meant *time between first and last
logged set* — excluding warmup, ending at the last tick rather than when you left, and
ballooning silently if a set went unlogged for a while.

This matters beyond stats: the whole program is built on time budgets (30 min weekdays,
90 Saturday, 60 Sunday). Without real durations, neither the user nor the model can tell
whether a 30-minute plan is actually a 30-minute plan.

Timestamps are set by Postgres (`now()`), not the browser, so a wrong phone clock or a
timezone change can't corrupt them. Sessions live in the DB rather than `localStorage`, so
the clock survives a killed tab. Forgotten sessions are auto-abandoned and excluded from
averages, and start/end stay editable — people *will* forget to hit start, and a design
that assumes otherwise just reintroduces bad data.

### Health data is an adapter interface, and manual entry ships first
**2026-09-27** — A web app cannot read Apple Health or Health Connect directly: both are
on-device only (Health Connect has no cloud API). Google Fit's REST API shuts down end of
2026, and the legacy Fitbit Web API was decommissioned 2026-09-30 in favour of the Google
Health API. Aggregators that paper over all this (Terra, Junction/Vital) start at
$300–400/mo, which is not defensible for four users.

So `HealthProvider` is an interface with three implementations, cheapest first: manual
entry on the check-in form, an iOS Shortcuts automation POSTing to a webhook (free, no
native app), and Google Health OAuth. Manual ships first because it unblocks everything
and remains the fallback whenever a sync breaks.

### Build against the Google Health API, never the Fitbit Web API
**2026-09-27** — The Fitbit Web API is decommissioned 2026-09-30. Tokens do not transfer;
auth moved to Google OAuth 2.0. Any snippet using `api.fitbit.com/1/user/-/...` is dead
code, including ones an LLM may confidently produce from memory. Reference:
`developers.google.com/health`.

### Next.js 16, not 15
**2026-09-27** — The plan specified Next 15; `create-next-app@latest` installed 16.3.6.
Taking the newer version rather than pinning backwards. Note that Next 16 has breaking
changes relative to most training data — the scaffold's own `AGENTS.md` says to read
`node_modules/next/dist/docs/` before writing code, and those docs are bundled locally.

### Hosted Supabase, no Docker, migrations over `npx`
**2026-09-27** — Local Supabase requires Docker, which isn't installed and isn't worth the
setup for a four-user app. Running migrations from `supabase/migrations/` against the
hosted project via `npx supabase db push` keeps the schema in version control (the real
goal) without a local stack or a global CLI install.

### Two copies of the workbook, and the importer read the stale one
**2026-09-29** — Twice-corrected, so the record is worth keeping straight.

The workbook exists in two places: `Personal Trainer/Navin_Training_Tracker.xlsx` (the
original scratch folder) and `personal-trainer/Navin_Training_Tracker.xlsx` (the repo).
The importer hardcoded the scratch path and, worse, did not print which file it read, so
it silently imported a five-week-old copy.

What the two contained:

| | Stale copy | Current copy |
|---|---|---|
| Logged sets | 14 | **155** |
| Sessions | 1 | **11** (24 Aug – 21 Sep) |
| Volume | 6,632 lbs | **120,285 lbs** |
| Exercises | 27 | **32** |

An earlier note here claimed the workbook held almost no history and that the first
generated week would therefore be baseline-setting. That was true of the stale copy only.
**21 of 32 exercises have logged sets**, so progressive overload has real data to work
from from day one.

Two separate mistakes, both worth naming:

1. **Counting `<row>` elements in the sheet XML counts formulas, not data.** The sheet has
   ~1000 rows of dragged-down formulas. Presence of a cell is not presence of a value.
2. **A tool that resolves an input path must report which path it used.** The stale import
   verified successfully — row counts and volume matched the source it read. Verification
   against the wrong source proves nothing.

Fixes: the importer now prefers the repo copy, prints the resolved path with size and
modified time, and warns when another copy on disk is newer.

### Pruning removed exercises, but never ones with history
**2026-09-29** — Updating the workbook renamed two lifts for equipment specificity
(`Romanian Deadlift` → `Romanian Deadlift (DB)`, `Calf Raise` → `Calf Raise (Seated)`),
leaving the old names orphaned in the database. Stale rows are not harmless: they stay in
the exercise library the model programs against, carrying out-of-date baselines.

`--prune` deletes exercises absent from the Dashboard **only when no `set_logs` reference
them**. An exercise that still has logged sets is almost certainly a rename and needs a
human mapping decision, so it is reported and never deleted — losing training history to
a tidy-up is far worse than tolerating a stale name.

Note that the set-count verification alone would not have caught this: the orphans had
zero logged sets, so source and database row counts matched while the exercise table
quietly held 34 rows against the sheet's 32. Per-table counts are checked now.

### `increment_lbs` is derived from the sheet, not guessed
**2026-09-29** — For most lifts the recorded `baseline → next target` delta *is* one
increment (DB Shoulder Press 45→47.5, Lateral Raise 17.5→20, Pushdown 50→52.5), so the
importer uses that delta whenever it is ≤5 lbs. Leg work is the exception — Leg Press
230→275, Hack Squat 200→240 are aspirational goals rather than increments — so anything
larger falls back to an equipment heuristic (barbell 5, dumbbell/cable 2.5, bodyweight 0).

These values should be sanity-checked against the actual gym: a cable stack that moves in
5s or 10s would make a 2.5 increment unreachable, and the progression logic would then
prescribe a weight that cannot be loaded.

### Security and best-practice review, and the one real bug it found
**2026-11-15** — Full review of the branch. **No HIGH or MEDIUM security findings.**

Verified rather than assumed: the service-role key appears nowhere web-reachable (only
`scripts/` and integration tests); every Server Action checks `getUser()` except `signOut`,
which needs none; authorization never uses `getSession()`; no raw SQL or string
interpolation reaches a query; no `dangerouslySetInnerHTML`, `eval`, or `innerHTML`; **all
14 tables have RLS enabled with a policy**; no client component imports a server-only
module; and the built `.next/static` bundle was grepped for the **literal values** of all
three secrets, finding none.

Two attempted breaks that failed, worth recording so nobody re-litigates them:

- **The OAuth `next` redirect.** Backslash tricks like `/\evil.com` do not work, because the
  redirect is built as `` `${origin}${target}` `` — origin is always prepended, so no input
  can reach another host however the browser normalises the path.
- **Proxy path matching.** `pathname === p || pathname.startsWith(p + "/")` means
  `/loginfoo` is not treated as public. No prefix-confusion bypass.

**The real find came from the best-practice pass, not the security one.**
`app/onboarding/page.tsx` destructured only `data` from six pre-fill queries and discarded
`error`. A failed read therefore produced a *silently empty form* — and because the design
is "confirm rather than retype", submitting that form would have overwritten a real profile
with blanks. Data loss wearing the costume of a setup screen. It now throws with a message
telling the user to reload rather than fill it in.

Two low-severity items carried into the build rather than fixed here:

- `week_plans.generation_error` will store `err.message` from the SDK. RLS limits it to the
  owning user and SDK errors do not embed the key, but it should be truncated and
  key-shaped content stripped before storing.
- The `one in-flight generation per user` partial index can lock a user out permanently if
  a generation dies leaving the row at `generating`. Needs a staleness reclaim — flagged
  now because it only surfaces after something else has already failed.

### A committed plan is locked; adjustment is the only escape
**2026-11-15** — My design allowed regenerating a week at any time. The user's model is
better and is the one being built:

- **Before commit** — regenerate freely, or ask the coach to adjust and re-run. Nothing is
  committed, so nothing is lost.
- **After commit** — the week cannot be regenerated. The only way to change it is a
  mid-week adjustment, which rewrites the remaining days and leaves logged sessions alone.
- **Changing the check-in cycle** is the one exception, and it is explicit. The user picks
  either regenerating (and losing the week's progress) or starting a fresh cycle from a
  chosen day.

The reasoning, in the user's words: otherwise the user "can't regenerate, only do mid-week
adjustments". Free regeneration turns the plan into a slot machine — reroll until Thursday
is not leg day — which costs $0.14 a spin and quietly destroys the progression discipline
the whole app exists to enforce. A plan you can reroll is not a commitment.

**Known consequence of the v1 scope:** mid-week adjustment is deliberately out of the first
build, so a committed plan is temporarily immutable. Acceptable for the first real test
(commit, train, log), and the gap closes with the mid-week view.

### /plan v1 scope: generate, review, commit
**2026-11-15** — The first build covers the check-in path only: enter this week's notes,
generate, read it, commit it. Deliberately excluded:

- **The mid-week status view.** It needs logged sessions to show anything, and there are
  none yet — building it now means designing against imagined data.
- **Inline editing** of exercises and weights. The review stage offers accept, regenerate,
  or a free-text correction that re-runs generation. Inline editing is a lot of UI for a
  problem we cannot yet size: we do not know whether generated plans are usually 90% right
  or usually fine as-is.

The free-text correction is the same affordance as the contextual Ask in the designs, and
costs one generation per use.

### The rules layer works — verified against a generated plan
**2026-12-01** — With twelve seeded rules in context, generation was checked
programmatically against every one. **All twelve held**, including several the model had
no way to infer from the data alone:

| Rule | Outcome |
|---|---|
| Never leg press the day after PT | Leg press on Saturday; PT was Tue/Thu |
| Straight sets only | Zero supersets across 19 exercises |
| No two barbell presses in a 30-minute session | Max one |
| Triceps before biceps | Pushdown at position 5, Hammer Curl at 6 |
| Explicit rep targets, never ranges | Zero ranges of 19 prescriptions |
| Hold Tricep Pushdown at 40-45 | Programmed at 40 |
| Incline Bench early, no legs before it | Position 2 in a 60-minute session |
| No calf raises, hack squat, or RDL | None present |
| Lateral Raise is an anchor | Appeared twice |

More telling than the compliance was the prose. The week note cited the correction by
name — *"PT is a leg session, so your loaded leg work sits on Saturday… nowhere near the
day-after rule"* — and escalated an instruction that had failed: *"Lat pulldown has been
12/12/10 at 120 for three weeks and me telling you to pace set two has not fixed it, so it
is now two sets at 120."* It also honoured the substitution rule in a way that respected
the restriction behind it: *"If every sled is taken, wait rather than substituting a
standing movement."*

Cost: 5,387 in / 7,473 out, $0.214, 102s. The rules added about 8.6KB of context and
roughly four cents per generation.

### The core-ordering check rejected a correct session
**2026-12-01** — The single warning from that run was the validator's fault, not the
plan's. `validatePlan` required core work to sit in the *final* slot, so a session
correctly ending with two core movements — Hanging Leg Raise then Cable Crunch — was
flagged.

The actual rule is that **nothing non-core follows core**, which permits any number of
core movements at the end. Fixed and covered by five cases, including core sandwiched
between accessories, which must still fail. Re-validating the same plan afterwards gave
zero warnings.

Worth noting the shape of this: an over-specific rule that happened to match every case
seen until then. "Exactly one at the end" and "nothing after" agree on every single-core
session, and only diverge on the first session with two.

### Coaching rules: the correction history
**2026-12-01** — Everything in `lib/coach` built a **state snapshot** — what is true about
the user now. `docs/method/coaching-method-navin.md` named the gap precisely: *"The facts
transferred. The judgment didn't."* What makes coaching feel personal is a **correction
history**, and nothing in the app could create or store one.

`coaching_rules` holds what the system learned about *reading* this person, which is a
different kind of knowledge from what they declared about themselves:

- **constraint** — the user declares it, the coach obeys. *"No calf raises."*
- **rule** — the system was wrong and noticed. *"The second tricep exercise in a session
  is not a strength measurement."*

Constraints come from the athlete; rules come from being wrong.

Design points worth keeping:

- **Origin determines authority.** A `correction` outranks a `stated` preference, which
  outranks an `observed` inference, and the prompt groups them under headings that say so.
  The athlete was right in every disagreement about their own body or gym across fourteen
  weeks, so a rule they wrote must not be re-litigated by the model.
- **Rationale is mandatory**, enforced by a check constraint. A rule nobody can re-judge
  is a rule nobody can retire, and an unretirable rule accumulates forever.
- **Superseding keeps both rows.** Editing in place would destroy the answer to "why did
  the coach start doing this?", which is the question a correction history exists to
  answer.
- **`exercise_name` is a name, not a foreign key**, so a rule survives its exercise being
  renamed or dropped from the library.
- **`last_seen_at`** distinguishes a rule that has stopped being relevant from one that was
  wrong — the first is a retirement candidate, the second is a correction.

Twelve rules seeded from the method document: two corrections, four stated preferences,
six observed. They add about 8.6KB to the prompt (4.1KB to 12.7KB), which at current rates
is roughly four cents a generation — cheap for the thing that makes week thirty different
from week three.

What is still missing is the loop that *writes* a rule: the coach noticing a prescription
and an outcome disagreeing, or the user correcting it. Until that exists this is a better
container, not yet a learning system.

### An integration test that failed with the calendar, not a defect
**2026-12-01** — `derives observed behaviour from real sessions` asserted
`totalSessions > 0` against a six-week window. The logged history is fixed at 21 September
while the window moves with the calendar, so the assertion was true when written and
quietly became false as those sessions aged out.

Rewritten to assert what must hold regardless — finite, non-negative derived figures even
with an empty window — rather than a count that decays. Worth generalising: an integration
test against fixed historical data must not assert anything that the passage of time can
falsify.

### Generation runs at effort `medium`, measured not assumed
**2026-11-15** — Against real data, with identical context and prompt:

| | `high` | `medium` |
|---|---|---|
| Time | 115.6s | **71.5s** |
| Cost | $0.237 | **$0.141** |
| Output tokens | 8,261 | 5,110 |
| Validation warnings | 0 | 0 |

38% faster and 40% cheaper, with no detectable loss. The medium run still deferred to the
ortho ("if the clearance came with limits I haven't been told, follow theirs over mine"),
left Thursday clear for volleyball, put legs on the only day free of both sports, and noted
the banked Flat Bench 140. That is the whole behaviour the prompt was tuned for.

Raise it back to `high` only if plan quality visibly degrades — not pre-emptively. Note
that lowering effort cuts thinking tokens, which is why it is cheaper *and* faster, unlike
fast mode which buys speed at double the price.

### The local schema harness was weaker than production
**2026-11-15** — Migration 0008 added two enum values and created a partial index
referencing one of them in the same file. `./scripts/verify-schema.sh` passed. `supabase db
push` rejected it: *unsafe use of new value "generating" of enum type* (SQLSTATE 55P04).

The cause is that `psql` autocommits each statement by default, while `supabase db push`
applies a migration file inside a transaction — and Postgres forbids using a newly-added
enum value within the transaction that added it. **The harness was verifying under weaker
rules than production**, which is not verifying.

Fixed at the class level rather than the instance: the harness now passes
`--single-transaction`, matching how the real deploy applies a file. Confirmed by
reassembling the broken migration and watching the harness reproduce the exact production
error, then splitting it into 0008 (add the values) and 0009 (use them).

Same shape as the stale-workbook bug: a check that passes against different conditions than
the real thing proves nothing.

### Plan generation takes ~115s, which breaks a serverless deploy
**2026-10-31** — Measured, not estimated: assembling the context takes **0.7 seconds**, and
the model call takes **115.6 seconds** (2,673 in / 8,261 out, effort `high`).

**Correction, 2026-11-15.** This entry originally said Vercel's Hobby plan caps a function
at 60 seconds and called that a hard blocker. **That was wrong.** Vercel's limits page
states that Functions run on Fluid Compute, enabled by default, where Hobby allows
**300s default and max** and Pro allows 300s default / 800s max. 115.6s fits comfortably.
The claim came from pre-Fluid-Compute knowledge and was not checked before being written
down.

What survives the correction is the user-experience argument, which was always the better
one: **two minutes in front of a spinner is bad regardless of what the platform permits.**
There is also a 120s proxied-request timeout on the same page — it applies to rewrites to
external destinations rather than to a project's own functions, but 115.6s against any 120s
ceiling is a four-second margin and not something to design on.

So the conclusion changes from "this cannot be a single request" to "this can be, and still
should not be". Generation gets kicked off, the user gets an immediate response, and the
screen shows progress while it works.

Options still open on top of that, for latency rather than for correctness:

1. **Lower `effort`** from `high` to `medium`. The comparison run timed out before
   completing, so there is still no quality-versus-latency data.
2. **Trim the output.** 8,261 output tokens is a lot of prose, and time scales roughly with
   it — but the week note and coaching notes are the best part of the product.

Worth keeping as a lesson separate from the facts: a platform limit recalled from memory is
a guess. This one was written into three documents and shaped a phase plan before anyone
checked it against the vendor's own page.

### Activities outside the gym are load, not rest
**2026-10-31** — Onboarding asked nothing about sport or cardio, so the coach treated every
non-gym day as full recovery. That is wrong for anyone with a sport: a hard Tuesday game
means Tuesday legs competes with it and Wednesday legs lands on sore ones, and somebody
already running three times a week does not need conditioning added on top.

`user_activities` is a table rather than free text because the coach reasons per weekday,
which means it has to be queryable. Each row carries the activity, the weekdays it usually
falls on (empty meaning irregular, which is still useful), and an intensity.

The effect was immediate and unprompted. With basketball Tuesday and volleyball Thursday
both marked hard, the generated week moved **every** leg movement to Saturday: *"basketball
Tuesday and volleyball Thursday are hard leg days, so loading quads Monday or Friday would
wreck one or the other."* Nothing in the prompt mentions quads.

### Onboarding needed a completion gate
**2026-10-31** — Signing in landed on the placeholder home rather than setup, because
nothing distinguished a new user from a returning one. The signup trigger creates the
profile row at signup, so its existence proves nothing.

`profiles.onboarded_at` is the signal, and `/` redirects when it is null. A timestamp
rather than a boolean, so it also records when — useful when a profile looks stale. The
decision lives only in `/`, deliberately: the auth callback does not duplicate the check,
since two places that can drift is worse than one redirect hop.

### UI corrections from using the flow
**2026-10-31** — Four things surfaced only by walking through it on a phone.

**Height is a feet/inches pair of native selects**, not an inches field. A native select
renders as a scroll wheel on iOS, which suits a small fixed range, and it removes the "is
75 inches or centimetres?" ambiguity a bare number invites. Stored as total inches, which
is what the database and waist-to-height want.

**Goal reordering moves the items.** The first version renumbered them in place, which
reads as a bug rather than a reorder. Selected goals now sit in their own ordered list that
visibly re-sorts, with a "Top" action — a genuine drag-and-drop is fiddly on mobile and
needs a library for little gain over one tap.

**Exclusions search the whole library**, plus free text for anything not in it. A
seven-item shortlist is a starting point, not a complete answer to what somebody will not
do.

**Birth year is a select too**, newest first, since most users are nearer the recent end.

### A test that passed by accident, and two credentials that expired
**2026-10-31** — Picking the project back up after three weeks surfaced three things.

**The Anthropic key expired**, exactly as designed — created 29 September with a 30-day
expiry. The failure is a bare `401 invalid x-api-key`, which is precisely the "looks like
a bug" outage the 30-day choice was recorded as costing. Worth noting the calendar
reminder was set 3 days ahead and still was not acted on; 5 days would be better.

**The Supabase project auto-paused** after 7 idle days on the free tier. The symptom is
not an error but `NXDOMAIN` — the DNS record disappears entirely, so it reads as a network
fault rather than a paused project. `npx supabase projects list` reports
`status=INACTIVE`, which is the quickest way to tell the two apart. No data was lost:
all 37 exercises, 155 set logs and 120,285 lbs of volume came back intact.

**An integration test had been passing vacuously.** It resolved an exercise name with
`[...byId.keys()].find((n) => byId.get(n))`, which always returns the first key in the map
regardless of which progression entry is being checked — so it compared an unrelated
exercise against the no-history set. It only surfaced when the map's iteration order
happened to change.

The code was always correct; the assertion was not. Rewritten to resolve the id properly
and to assert in both directions: no lift without history is ever given a weight increase,
and every lift without history is marked for calibration. Same lesson as the UTC date bug
— a green test is not evidence until you have seen it fail for the right reason.

### Split preference, incline priority, and compounds as a guideline
**2026-10-10** — Three changes from reviewing generated output as the user rather than as
the builder.

**`profiles.split_preference`** (push/pull/legs, upper/lower, full-body, coach-decides)
shapes which sessions exist before exercise selection happens. Full-body is offered
deliberately for beginners — one push, one pull and one leg compound per session gives
higher frequency per muscle group, more practice per movement, and it still works when
only two sessions actually happen in a week.

**Incline pressing is marked `favourite`, flat is not.** Goal-aligned rather than
arbitrary: upper-chest thickness contributes to the shelf a v-taper reads from, where flat
pressing is more general mass. `favourite` is deliberately weaker than `anchor` — it
biases a substitution when two exercises do the same job, rather than demanding frequency.

**The two-compound cap became a guideline**, and the user's reasoning was better than the
rule. A pull-up with no logged history is a few working-up sets, not a full systemic load,
so counting it as a loaded compound is wrong. The validator now only counts compounds
*with history* and warns above three.

**Session size excludes the core finisher.** Four exercises in 30 minutes, plus warmup and
optional core. The arithmetic is tight — one compound at 120s rest plus three accessories
at 75s plus warmup and core comes to about 33 minutes — but the user's actual median
session is 31 minutes against a 30-minute budget, so it describes what already happens
rather than an aspiration. The consequence is that accessory rest has to stay near 75
seconds, which the existing time check enforces.

**Saturday dropped from 90 to 60 minutes** (2026-10-10). Generation had three times filled
or overrun 90, while the longest real session on record is 88 minutes against a median of
31 — the budget was aspirational and the plans were honouring the aspiration.

Dropping it was not sufficient on its own: the next generation produced seven exercises
against a six ceiling. The exercise limit was stated in the structure guidance but absent
from the hard constraints, and the model treated the ceiling as a number to round up from.
Restating it as a constraint — "these are ceilings, not targets; if a session needs one
more exercise, it needs fewer sets on the ones already there" — produced a clean week with
zero warnings.

Worth generalising: a number that matters belongs in the constraints section, not the
advice section. Guidance gets weighed; constraints get followed.

### Session structure is enforced, not prompted
**2026-10-10** — The first generated plans were well-reasoned but structurally wrong in
ways prose instructions would not reliably fix. Lateral Raise — 28 logged sets, the
most-trained lift in the library by half again, and the highest-leverage movement for a
v-taper — appeared **once** across four sessions. Saturday had nine exercises. Pull-ups
sat fourth. No warmup time was reserved, so every 30-minute session was really 40. And
there was no core work at all, because the library had six muscle groups and none of them
was core.

Rather than ask the model more firmly, the rules became data the validator asserts:

- `exercises.movement_type` (compound / accessory / core) — sessions must open with one or
  two compounds and finish with core. A session done in the wrong order is a worse session:
  the hardest movement done last is the one that teaches you least.
- `exercises.preference = 'anchor'` — must appear at least twice a week. `favourite`
  existed but nothing was set to it and the prompt treated it as a weak tiebreaker.
- `planned_sessions.warmup_min` / `warmup_note`, counted **inside** `time_budget_min`
  rather than added to it.
- Exercise-count ceilings by budget: 4 for 30 minutes, 6 for 60.
- Five core movements seeded into the library.

**Pull-ups are classified compound, against the user's own suggestion** that they were an
accessory. A pull-up is the most demanding pull available, and with zero logged sets,
calibrating it while fatigued produces a bad baseline that every later week progresses
from. Round two opens Tuesday with it.

Also added explicit medical guidance to the system prompt — never diagnose, never estimate
recovery time, defer to any named clinician, state assumptions about partial clearance.
The fractured-ankle scenario had handled this well *by default*, which is not the same as
by design.

### The fallback plan was itself a bad week
**2026-10-10** — Tightening the validator immediately failed the deterministic fallback,
which built sessions by grouping the library by muscle group. With seven groups across
four days that produced a **"Biceps day"** and a **"Core day"** — the latter containing no
compound at all, and core work first rather than last.

Rewritten around movement patterns (push / pull / legs), filtered to patterns that
actually have a compound available, with anchors placed before accessories so they cannot
be crowded out. It now passes every rule the validator enforces, anchors included.

Worth keeping: the fallback is the safety net for a failed generation on a check-in
evening, so it cannot itself be the thing that produces a nonsense week. Asserting it
against the same rules as a real plan is what caught this.

### A substring regex classified every machine exercise as bodyweight
**2026-10-10** — The importer decided bodyweight with
`/pull-up|dip|chin/i.test(name)`. **`/chin/` matches "ma-CHIN-e."** So Rear Delt Fly
(Machine), Preacher Curl (Machine), and Tricep Extension (Machine) were all stored with
`unit = 'BW'` and `increment_lbs = 0` — and `lib/progression.ts` refuses to add weight to
a bodyweight movement, so those lifts would have been stuck on "add reps" permanently.
Rear Delt Fly (Machine) had 40 lb × 12/12/12 logged against it.

A second, independent bug in the same function: `baseline === 0` was treated as a
bodyweight signal, but zero means *not measured yet*. That wrongly caught Cable Fly /
Pec Deck.

Fixes, in order of how much they matter:

1. **Logged data outranks the name.** Anything with a non-zero weight recorded against it
   is loaded, whatever it is called. This is the signal that should have been primary — a
   name is a guess, a logged weight is evidence.
2. Patterns are word-anchored (`/\bchin[-\s]?ups?\b/i`). A substring regex over
   user-visible names needs boundaries.
3. A zero baseline leaves the unit as `lb` and lets the calibration week establish it.

Seven exercises were marked bodyweight; two actually are. Found because a generated plan
said *"Bodyweight, so there's nothing to add but reps"* about a machine — the validator
flagged the weight mismatch and reading the note explained why.

### Bodyweight exercises take a null weight, not zero
**2026-10-10** — `validatePlan` demanded `target_weight === nextWeight`, and
`progression.ts` reports `nextWeight = 0` for bodyweight movements, so a correct plan
prescribing `null` was flagged as wrong. Null is the honest answer for a movement with no
external load; zero is a number that means nothing. The validator now accepts either for
`unit = 'BW'` and rejects any actual weight.

### Dates are computed in the user's timezone, never UTC
**2026-10-05** — The context assembler reported 11 training sessions as 10. The cause:
`new Date().toISOString().slice(0, 10)` returns the **UTC** date, and at 22:40 Eastern it
is already tomorrow in UTC. That shifted the history window by a day and dropped the
oldest session, which sat exactly on the boundary.

The bug was invisible in tests — both the assembler and the test used the same wrong
clock, so they agreed. It surfaced only from reading the printed output against a known
count. Worth remembering: **a figure that looks plausible is not verified**, and two
components sharing a mistake will always agree.

`profiles.timezone` exists for this. `assembleCoachContext` now derives `today` from it,
and `today` is an optional override used only to make tests deterministic. Anything
date-boundary-sensitive — which day's session is "today", which week a log belongs to,
whether a check-in is due — must go through `todayInTimezone()`.

### `reps` is nullable in the type system, not just the database
**2026-10-05** — `SetLog.reps` was typed `number` while the column is nullable and
`progression.ts` explicitly handles null reps — that nullability is the whole "unreported
reps never earn a weight increase" rule. The type was lying about precisely the case the
rule exists for, and the compiler caught it the moment the assembler tried to pass real
rows through.

### Inferred rep targets are a known weakness of imported history
**2026-10-05** — Logged sets record what was achieved, not what was prescribed, so for
imported history the assembler infers the target as the highest rep count in the session.
That biases toward "earned": three uniform sets of 10 always read as clearing a target of
10, even if the real prescription was 12.

Accepted deliberately, because the alternative is worse — refusing to progress anything
without a stored prescription would stall every lift in the imported history. It is also
self-correcting: once plans are generated by the app, `planned_exercises.target_reps`
holds the real prescription and inference stops being used. Treat the first generated
week's "earned" list with mild suspicion.

### Anthropic auth: API key now, Workload Identity Federation later
**2026-09-29** — Anthropic supports Workload Identity Federation (WIF): a workload
presents a short-lived OIDC token from its platform and exchanges it for an Anthropic
bearer token, so no long-lived secret lives in the deployment. It works with Vercel, whose
functions are issued an OIDC token. We are deliberately not using it yet.

- **It adds a mechanism rather than removing one.** A laptop is not a federated workload,
  so local development still needs an API key (or an `ant auth login` OAuth profile). WIF
  on Vercel plus a key locally is two credential paths, not zero.
- **Setup is non-trivial**: admin/owner role on the Anthropic org, a service account, and a
  federation rule trusting Vercel's OIDC issuer.
- **The current blast radius is small.** The key is in a gitignored `.env.local` and
  Vercel's encrypted environment variables, never in git, and is scoped to a workspace with
  a monthly spend cap.
- **Deferring is free**, which is the deciding factor. The SDK auto-detects WIF from
  environment variables, so `new Anthropic()` is unchanged either way. Adopting it later is
  a configuration change, not a refactor.

**Switch when** any of these becomes true: users beyond the initial four (especially paying
ones), CI that calls the API, more than one person able to read the key, any compliance
requirement, or the point where rotating the key feels risky.

**Trap for that future change:** a set `ANTHROPIC_API_KEY` silently outranks WIF in the
SDK's credential resolution, and an *empty* `ANTHROPIC_API_KEY=""` still wins its
precedence slot and authenticates with an empty key. It must be genuinely unset.

### API key: 30-day expiry, inside a spend-capped workspace
**2026-09-29** — Two independent controls, because they bound different risks:

- **Workspace spend cap** (`personal-trainer` workspace, $20/month) bounds *cost*. The
  realistic way to lose money is a looping API call against Opus 5 pricing, not a stolen
  key. Adjustable at any time.
- **30-day key expiry** bounds *exposure*. Chosen over `Never` deliberately: this is a
  first deployment, and the plausible leak paths early on are a screenshot, a pasted log,
  or a stray `git add` — all of which a time-boxed key caps whether or not the leak is
  noticed. `Never` assumes the leak gets caught.

A forced rotation is also cheap practice while the stakes are near zero: better to learn
the procedure on an app with four users than to discover it under pressure later.

**The cost of this choice** is that expiry cannot be extended after creation, so the app
*will* stop working on the expiry date, and the failure looks like a bug rather than an
expiry: requests fail with a 401 and an `authentication_error`. Mitigations: note the date,
set a reminder several days ahead, and treat an unexplained 401 as "check the key expiry
first". Rotation means creating a *new* key and updating it in both `.env.local` and
Vercel's environment variables — the old key cannot be renewed.

App users never hold API keys: the server holds one and serves everyone. So the expiry
burden stays at one key in two places regardless of user count.

### Import the spreadsheet history in Phase 0, not later
**2026-09-27** — Plan generation progresses *from* history. With an empty database the app
would be strictly worse than the spreadsheet on day one, and the progression logic would
have nothing to act on. Historical sessions get `started_at`/`ended_at` left null rather
than invented, since those durations genuinely aren't known.

## A computed number must reach the model, or computing it was pointless

**2026-12-03** — `progression.ts` is deliberately the authority on weights: the rule lives
in code so the model cannot negotiate with it. That only holds if the result is actually
handed over. The `establish_baseline` branch computed a baseline weight and then rendered
a prompt line that omitted it, which is the same failure as not computing it at all — with
the added cost that every layer in between looked correct under inspection.

The guard is a test that reads the *rendered prompt*, not the progression state. Asserting
`progressionState()` returns 45 would have passed throughout the bug's life. The seam worth
testing is the last one before the model, because that is where a value can be silently
dropped.

Related: `establish_baseline` was a single action covering two situations that call for
opposite prescriptions. Where one action name maps to two behaviours, the split belongs in
the data, not in prose that the consumer has to interpret. The action is still one value;
the consumer now branches on `nextWeight > 0` rather than on a heading's wording.

## A fact true of the database can be false about the user

**2026-12-03** — The app's history ended on 21 September, so "your last logged set was 21
September" was a correct statement about the data and a wrong statement about the person.
A full-body re-entry plan was built on it, at roughly two-thirds of the loads he was
actually using, because every layer beneath the claim behaved correctly.

The lesson is not to distrust the database. It is that **a conclusion about the user drawn
from an absence of data should be stated as what it is** — "the app has nothing logged
since 21 September" rather than "you have not trained since 21 September" — because the
first invites the correction and the second forecloses it. The hedge that did eventually
surface the truth was asking him to confirm the layoff, not the plan itself.

## Confidence is part of the data, not a note about it

**2026-12-03** — The imported export distinguishes `logged`, `reported`, `partial`,
`snapshot` and `unconfirmed`. Collapsing those into "a session row exists" would have put
sessions with unrecoverable numbers in front of a progression model, and would have made a
prescription nobody confirmed indistinguishable from a performed session.

`sessions.data_quality` stores the distinction instead, with the rule that
`attendance_only` counts towards frequency and never towards progression. The alternative —
filtering at import and keeping the schema simple — loses the reason a session has no sets,
which is exactly the thing a later reader needs.

## Store the resolution the data actually has

**2026-12-03** — `set_logs.reps` was `smallint` and the source contains `120 x 9.5`.
Rounding up fabricates clearing a rep range and earns an increase that was not earned;
rounding down was safe in this instance only by accident. Widening the column to
`numeric(4,1)` removes the choice rather than making it carefully.

The change had a consequence worth recording: `inferTargetReps` built a rep-range string
with `String(Math.max(...reps))`, which `parseRepRange` throws on for `"9.5"`. Allowing
better data into the spine broke a consumer three layers away, and it did not fire only
because one set happened to be a whole number. Widening a column is never only a storage
change — every reader that assumed the old domain needs checking.

## Known durations are not unknown durations

**2026-12-03** — `0001` deliberately left historical `started_at`/`ended_at` null on the
grounds that those durations were not known. For the workbook that was true. For this
export it is not: 13 sessions carry a real length, and what is unknown is only the time of
day.

`reported_duration_min` keeps both facts rather than trading one for the other —
synthesising timestamps would have invented a clock, and dropping the duration would have
lost the single number the app's time-budget premise rests on. The coach's median session
length had been null for the entire life of the app; it now reads 34 minutes.

## Capacity is derivable; allocation is not

**2026-12-05** — Session duration had to enter the split guidance: three days of 30 minutes
is not a full-body week, and saying "3 days → full body" without that is advice that
cannot be followed. The honest part is arithmetic — a 30-minute session fits about four
exercises at three sets each, so three short days is 36 sets against a 40-set floor for the
primary four, and the callout can therefore cost the fix ("add one more day → 54") instead
of just objecting.

The dishonest part was attempted twice before being abandoned. First a fudge factor, then
per-split templates, both invented — the templates pinned shoulders at six sets regardless
of the split, which is not a thing anyone measured. **How many sets a specific muscle should
get in a specific split is not derivable from anything this app knows.** The line is now
drawn: capacity in code, allocation to the model, and per-group set counts stay off the
dashboard until there are real weeks to measure rather than a model to invent.

## Principles are checkers, not prose

**2026-12-05** — The ask was for guiding principles shown at design time and at the end-of-
week review. The cheap version is a paragraph in the system prompt and a paragraph on the
dashboard, which drift apart the first time one is edited.

Instead each principle is an object carrying its statement, its reasoning, and up to two
functions: `checkPlan` against a generated plan, `checkActual` against what was performed.
`renderPrinciples()` builds the prompt text from the same objects, so the figures quoted to
the model come from the function the checks use and cannot disagree with it. The consequence
worth stating: no principle can exist as text that nothing tests, and a principle that
cannot be checked either way does not get added.

Nothing blocks. Findings are warnings the model is told to answer, because a hard frequency
block makes a three-day week unplannable — worse than an imperfect plan.

## Buckets stay buckets

**2026-12-05** — Protein is logged as one of four buckets rendered in grams ("150-189 g"),
not a percentage and not a yes/no. Both rejected alternatives came from the same user
observation: 160 g against a 190 g target is a good day, so yes/no throws away the
distinction that matters, and a percentage makes the user compute 90% of 190 standing in a
kitchen.

Nothing anywhere reconstructs a gram figure from a bucket. A midpoint would be a number he
never gave, and every average downstream would inherit it. The Review scorecard therefore
reports "hit or solid on 4 of 9 days" rather than an average intake, which is less precise
and the only honest option.

## Two windows that must agree should not be two numbers

**2026-12-05** — `/review` derived its own four-week window while `assembleCoachContext`
truncates history to `windowWeeks`. Verified against live data: asking for twelve weeks
while the context had loaded four reported every primary group as badly under-trained —
the sessions were missing, not the training, and the output was indistinguishable from a
real finding. The window is now read from `ctx.windowWeeks`. The general form: a derivation
that filters a window must take it from whatever loaded the data, never restate it.

## The library is global as a source, per-user as rows

**2026-12-06** — There was no code path giving a new user any exercises, so user two of any
sex onboarded into an empty library and plan generation could not work. The architecture
this was measured against calls the library global, and that is right — but the per-user
copy has to stay, for two reasons that are not going away:

- `set_logs.exercise_id` points at a user's row. A shared row cannot carry one person's
  history, and repointing history at a global row would mean one person's logged sets
  hanging off a row another person can exclude.
- `preference` (favourite / excluded / anchor) is per-user by definition. One person's
  excluded lift is another's anchor.

So `exercise_library` is the global source of truth, readable by any signed-in user and
writable by nobody — changes ship as migrations. `seed_exercise_library()` copies it into
`exercises` for the caller, and **declines if they already have a library**. Not an upsert:
the one existing user built his library from real history, and silently adding 30
movements to it would change what the coach may program without him asking.

Divergence after seeding is correct behaviour, not drift. One person's gym has a hack
squat and another's does not.

## Equipment had to be populated for the gate to mean anything

**2026-12-06** — 35 of the 37 existing exercise rows had `equipment` null, and null passes
the filter in `assemble.ts` by design — absence of data is not evidence the gym lacks it.
Correct for imported history, but it left the gate close to inert, which only went
unnoticed because there was one user and the gym matched the library.

Every row in `exercise_library` carries equipment, using the onboarding vocabulary
lowercased. Verified live: zero non-bodyweight rows without equipment, and a
dumbbells-only user still gets a compound for all five primary groups — Chest, Back, Legs,
Glutes and Shoulders. Without that last property a traveller or a home-gym user would get
a library the coach cannot build a plan from.

## Glutes is a secondary group, and only checked if the user can train it

**2026-12-06** — The new library has Glutes as its own muscle group. Filed under Legs,
glute work is invisible to anyone tracking it, which defeats the point of grouping by
muscle at all.

That forced a tier decision. Promoting Glutes to `PRIMARY_GROUPS` would raise
`CAPACITY_FLOOR` from 40 sets to 50 for every user, including those who never asked for
glute work. Leaving it out of both tiers would make it invisible to every check — exactly
the failure the tiers exist to prevent. So it joins `SECONDARY_GROUPS`: one direct session
a week. Tiering by goal is the real answer and arrives with `glute_focus`.

A consequence worth recording, because it was nearly shipped as a bug: with Glutes in a
tier, the existing user's plans would carry "Glutes gets no direct work" forever — his
library has no glute movement, so the model is told to answer a finding it cannot act on.
The checkers now take `availableGroups` and only report gaps the user can close. An absent
list checks everything; an empty list checks nothing. Same lesson as before, in a new
place: an absence of data is not a fact about the user.

The group-frequency statement is now built from the two tier lists rather than written
alongside them, so adding a group rewrites the sentence the model reads.

## Weekly constraints are structured; prose is for what has no box

**2026-12-06** — The only per-week input was free text, and `## Days available this week`
was rendered from `day_preferences` — a standing preference. So a travel week could be
described in prose and hoped for, while the split recommendation and the capacity advice
were still computed from a normal week. Prose reaches the model's judgement; it cannot
reach a calculation.

Days and session lengths are now captured at the check-in, prefilled from the standing
preference and editable for the week. The notes box keeps everything that genuinely has no
structure: soreness, a borrowed gym, an event, how last week felt.

Two properties are load-bearing, and both are verified against live data:

- **The override never writes to `day_preferences`.** It goes to `checkins.user_constraints`
  and is keyed by week number, so it expires on its own rather than needing to be undone.
  A week spent travelling is not a change to how someone usually trains.
- **The prompt says the days are this week's.** Told "two days" with no qualifier, the
  model would reasonably conclude the user had scaled back and reprogramme the block around
  it.

`sessionsPerWeek` is now the lower of the stated commitment and the days available. Taking
the commitment alone plans four sessions into two days; taking the day count alone plans
six for somebody who said four.

An override with no days in it is a legitimate answer — "I cannot train this week" — so
`parseWeeklyDays` returns null for absent input and `[]` for an empty override, and the two
are never conflated. The prompt then asks for a rest week explicitly rather than letting
the model invent sessions.

## Plan keeps the workflow and loses the duplicate

**2026-12-06** — The week note and the session list are gone from Plan's committed state.
Both now live on Lift: the sessions as the seven-day strip that screen is built around, the
note collapsed under the hero card. That was the duplication that made the tab feel
redundant, and keeping both would mean two places to fix whenever either changed.

What stays on Plan is everything Lift cannot do: the check-in, generation, failure and
draft-review states, and the rebuild affordance for a plan built before the profile
changed. The draft review deliberately keeps the full plan — that is the screen where a
week is approved, and approving it one card at a time is worse.

## The tab bar was inside the phone's home-gesture strip

**2026-12-06** — Reported as "too narrow and tough to click with the phone's swipe up to
close". The cause was measurable: a 10px label with `py-1` inside a `pb-3.5` bar gave each
target about 20px of height, sitting in the bottom strip the system claims for its own
gesture. A tap aimed at a tab was competing with swipe-up and often losing.

Targets are now 56px — Apple asks 44pt and Android 48dp, and this is used one-handed with
a thumb, so clearing both with room to spare is the point — and the bar pads its bottom by
`max(10px, env(safe-area-inset-bottom))`, which lifts every target clear of the system
strip instead of overlapping it. That needs `viewportFit: "cover"` in the root viewport
export, without which `env()` resolves to zero and the fix silently does nothing.

## Lock-in periods, deferred to a release of their own

**2026-12-06** — Analysed and recommended in `PLAN-lockins-goals-and-navigation.md`, then
deferred by the user, with better reasoning than the case for building it now: the core app
is what feedback is being gathered on, and adding a feature whose view he cannot yet picture
makes that harder, not easier. He wants lock-ins to carry badges, challenges and
leaderboards as their own release.

The analysis stands and should be re-read rather than redone. One thing to carry forward:
the evidence against streaks is in that document, measured against his real fifteen weeks
— longest streak two weeks, reset to zero three times. Gamification is the stated goal of
that release, so the design question is which mechanics survive a four-week injury, not
whether to have any.

## The strength cards show the lift, the baseline and the shape

**2026-12-06** — The three cards reported "140 lb" under a heading of "Back + Arms", with
"42 sets · stalest 16d" underneath. Two problems, both raised by the user. The number did
not say which lift it belonged to, and set counts and staleness are inputs, not progress —
neither changes what you do next on a review screen. Staleness survives as the colour of
the bar, which is all the attention it was earning.

Each card now names its lift, shows the latest weight, the change since the first logged
session, and a sparkline of every top set.

**The sparkline is not decoration, and it is the part worth keeping.** Measured on real
history, the start-to-now delta alone is actively misleading:

| Card | Lift | Series | start → now |
|---|---|---|---|
| Back + Arms | Wide Grip Lat Pulldown | 145, 150, 150, 155, **120**, 140, 140, 140 | **−5** |
| Chest + Shoulders | Incline Bench | 115, 115, 125, 125, 125, 125, 115 | **0** |
| Legs + Core | Leg Press | 230, 270, 270, **220**, 250, 270 | **+40** |

Two of three cards report no progress or a loss, on lifts that were rebuilt from a 30-day
injury layoff. "Down 5 since August" and "rebuilt from 120 to 140 in three weeks, 15 off
your best" are the same data; only the second is true to what happened. So the peak is
drawn as a dashed reference line on every card and stated in the panel below, and the
series is charted rather than reduced to one number.

**A note for whoever picks up lock-ins.** The deeper issue is that the first logged session
is not a starting point — for imported history it is where logging began, mid-journey, and
here it lands three weeks before an injury. A lock-in window would give the baseline an
honest meaning for an existing user. That is now a second argument for that feature, from
a different direction than the consistency one.

## The three verdicts moved to the foot of their sections

**2026-12-06** — They were a stack of three paragraphs above any data. The answer now
closes the section it is about, which is the order the page is actually read in, and the
top of the screen starts with something to look at.

Keyed by section rather than ordered, so adding or reordering a section cannot silently
re-pair them. Section 03 gained a verdict it never had, because there is now nutrition data
to answer it with.

## Components are rendered against live data in a test now

**2026-12-06** — `components/review-screen.integration.test.tsx` renders the real Review
screen with the real database behind it and asserts what the markup says. It immediately
earned its place: it caught that "Wide Grip Lat Pulldown" clips to "Wide Grip Lat Pul…" at
a third of phone width — the exact guessing the change was meant to remove — and that two
of my own assertions were checking markup the component deliberately does not render,
because the detail panel shows one column at a time.

This needed the tsconfig `@/` path alias mirrored into both vitest configs; without it a
component importing `@/lib/...` cannot be loaded in a test at all.

## Review is outcomes first, then behaviours

**2026-12-06** — Reordered on the user's framing, which is better than the inputs/outcomes
split it replaces. Outcomes are strength and composition: what the work did. Behaviours are
consistency in the gym and outside it, which are the only things that move an outcome.
Outcomes lead because they are what someone opens the page to find out; behaviours follow
as the answer to why.

Order is now: strength, composition (weight beside body fat), consistency, nutrition.

Two things the reorder broke and the move exposed, both worth recording because they are
the general hazard of reordering a page:

- Copy that said *"the three inputs above are the only things that move this"* was sitting
  in a section that is now **above** those inputs. Prose that refers to layout position
  dies the first time the layout changes; it now says "the behaviours below".
- The section verdicts were keyed `"01"`–`"04"`. A comment right above them claimed they
  were keyed rather than ordered precisely so a reorder could not re-pair them — and a
  number *is* a position. They are keyed by name now: strength, composition, consistency,
  nutrition.

## Frequency is a bar against target, not eight sentences

**2026-12-06** — "Against your principles" printed up to eight findings of the form "Chest
averaged 1.3 sessions a week against a target of 2". Two problems, both raised by the
user. It was a wall of near-identical sentences, and calling them *your* principles was
wrong — the targets are the app's, the same for everybody, and the possessive implied the
user had set them.

`groupFrequency` returns the same counts as numbers, built from the same tier lists and the
same `countByGroup` as the written checker, so a bar and a finding can never disagree about
the same week. The screen draws one row per group with the target as a tick on the track.

The tick sits at 70% of the track rather than at the end, so exceeding the target is
visible. A bar that filled at target could never show three sessions a week, which is a
real and good thing to be able to see.

The neglect callouts ("Core has never been logged") moved inside the verdict. They are
recommendations about what to do next, which is the verdict's job — printed separately they
made the strength section three stacks of prose in a row.

## The navigation lag was a missing loading boundary

**2026-12-06** — Reported as "there is a lag when I click on the tab for the screen to
change". Measured rather than guessed, from this machine against the live project:

| | |
|---|---|
| Round-trip floor, one trivial query | 72 ms |
| `assembleCoachContext` (9 queries, parallel) | 158–275 ms |
| `/review` total database time | 283 ms |
| of which `planned_exercises`, awaited **after** everything else | 46 ms |

So the work is real but not slow. **The cause of it feeling frozen is that no route had a
`loading.tsx`.** Without a loading boundary App Router navigation blocks on the server
render: the tap registers, the old screen stays, and nothing moves until the queries
finish. Every route now has one, rendering a skeleton of the right shape plus the tab bar —
so the tab you pressed is highlighted immediately and the tap feels answered.

Also fixed: the `planned_exercises` query on `/review` was awaited after the parallel
batch had resolved, adding a full round trip for a query that depends on nothing the others
return. Folded into the batch.

Still open, and the real remaining win: `/review` calls `assembleCoachContext` — nine
queries assembling the full coaching context — and uses four things from it
(`exerciseSessions`, `progression`, `observed.medianSessionMin`, `windowWeeks`). A narrower
query set would cut the page's database time by roughly half. Deliberately not done
tonight: it is a refactor of the module every other screen depends on, and the loading
boundary already removes the symptom.

## The active tab needed more than a colour

**2026-12-06** — Reported as hard to see which tab is selected. It was muted grey against
sage text, which is a small difference to spot at a glance on a dark background. The active
tab is now a filled pill with a short rule above the label, so shape and fill carry it as
well as hue.

## The check-in was unreachable on the day it was due

**2026-12-06** — Reported as "the flow is broken". Diagnosed against the live project, and
it was two bugs stacked, both from one cause.

State at the time: week 14 active covering 3–6 Dec, **15 sets logged** against it, check-in
day Sunday, today Sunday 6 Dec.

1. **The blocker.** `requestPlan` refused outright: *"Week 14 already has 15 logged sets.
   Rebuilding would throw that away."* Correct for a rebuild — there was real work to
   protect — and wrong for a check-in, because logged work is the *normal* state of a week
   that is ending. Confirmed by `checkins` being empty: the request never reached
   generation.
2. **Hidden behind it.** Even with the guard passed, `planWindow` returned
   `{ start: 12-06, end: 12-06, days: 1 }`. A Sunday check-in would have produced a
   **one-day week** instead of 7–13 Dec, because the mid-week rebuild path was the only
   window logic that existed.

The cause of both: one code path served two intents that want opposite things from the same
inputs. A **rebuild** replaces the week you are in and must refuse once work is logged. A
**check-in** ends the week you are in and asks for the next one, and must never be blocked
by logged work.

`requestPlan` now takes an intent, and the judgement moved into `lib/coach/plan-request.ts`
as a pure function. That move is the real fix: the decision used to live inside a Server
Action reachable only through a browser session, so it was wrong in two ways at once with
nothing able to see it. `decidePlanRequest` is tested with the exact live numbers.

A check-in closes the outgoing week to `'completed'` rather than discarding it.
`week_plan_status` has had that value since 0001 and nothing ever wrote it. Discarding
would delete the prescriptions those 15 sets were performed against, orphaning them and
rewriting the week as never planned.

Two smaller things the same review turned up:

- `nextWeekNumber` returned an already-incremented number, and `decidePlanRequest` adds
  one. Both incrementing would skip a week number on every check-in, so it is now
  `highestWeekNumber` and returns the highest.
- The committed week's "Rebuild from current profile" button called `discardDraft`, which
  only deletes rows with status `draft` or `failed` — on a committed week it matched
  nothing and returned ok. A silent no-op that happened to work because `requestPlan`
  discards the rows itself. It has its own function now, and passes `intent: "rebuild"` —
  without which it dropped the user on the check-in screen where the only button planned
  *next* week instead, silently, looking like it had worked.

## Skipping a day is a decision, and the coach is told so

**2026-12-06** — A prescribed day that did not happen had no resolution. Sunday's "Lower +
Back Width" had no session and no way to say it was skipped on purpose, so it stayed
pending indefinitely.

The reason this matters beyond tidiness: **a deliberate skip and a repeatedly missed day
are opposite signals.** One says "I made a call, respect it", the other says "this day is
unreliable, stop scheduling it here". As an absence they are identical, and the app had no
way to tell them apart — so every unperformed day read as the second, which is how a coach
starts arguing with its user.

`planned_sessions.skipped_at` and `skip_reason`, set through `skip_planned_session`, which
**refuses a day that already has logged sets**. A day both trained and skipped makes
adherence uncountable and nothing downstream would report an error — every rate derived
from it would simply be wrong. Undo is one tap, because skipping is.

The reason is free text and optional. A skip with a reason is a coaching input worth
programming around; a skip without one still beats silence. The prompt is explicit that
these are not failures and are not to be lectured about.

`lib/lift/week.ts` gained a `skipped` state, checked *before* the past/future split: a day
skipped in advance is still skipped, and reading it as "planned" would keep offering a
session the user has already declined. A logged session still wins over a skip, since work
that happened is the truth.

## Server Action logic that decides anything belongs outside the action

**2026-12-06** — The general lesson from the above, and the second time this week. The
check-in bug was invisible because the decision lived inside a Server Action: unreachable
from a test, so the only way to exercise it was to be a signed-in user on the right day
with the right history. Two wrong answers coexisted there for as long as that code existed.

Same shape as the earlier finding about logic in a page file. If a function chooses
something — a window, a week number, whether to refuse — it goes in `lib/` with a test, and
the action does the I/O around it.

`tests/checkin.integration.test.ts` now covers the flow end to end on a throwaway user it
creates and deletes: a trained week, a skipped day, a check-in on the last day of the plan.

A cleanup note worth keeping: `DELETE /auth/v1/admin/users/{id}` over curl returned HTTP
200 without removing the user, and a leftover test account sat in the project for several
hours before it was noticed. The JS SDK's `auth.admin.deleteUser` does delete. Verify
teardown by listing, never by trusting the status code.

## The Plan tab had no way to check in

**2026-12-07** — Reported after a real attempt: the Lift tab's check-in CTA led to Plan,
which showed a headline and "See the week on Lift" and nothing else.

Mine, from the night before. `<CheckIn>` rendered only when `!status` — when there was no
plan at all — so once a week was committed the only branch that could render was
`<Committed>`. That had been survivable while `Committed` still showed the whole week;
gutting it to remove the duplicate session list left a screen with nothing on it but a link
somewhere else. Lift was simultaneously saying "check-in is 1 day overdue" and linking
there.

Two fixes, and the second is the one that matters:

- `Committed` now carries the check-in: primary once due, secondary and quiet before, with
  a caption saying which week it would build. Opening it swaps in the same `CheckIn` form,
  which says what it is closing and offers "Not yet".
- **The due-ness rule moved into `lib/lift/checkin.ts` and both screens read it.** Lift
  computed it inline; Plan did not compute it at all. Two screens disagreeing about whether
  the same action is available is the shape of the bug, not a detail of it.

A second bug surfaced while verifying, from the same root — what happens when a week ends:

**Lift anchored its week strip on `activePlan.starts_on`.** Correct while the plan covers
today, wrong the moment it does not. On Monday 7 Dec with a plan that ran 3–6 Dec, the
strip showed 30 Nov – 6 Dec: a week with no "today" in it, no today-outline anywhere, and
the day the user was standing in nowhere on screen. It anchors on today once the plan is
spent.

And the reminder itself looked for the check-in weekday inside whatever week the strip was
showing. With the strip fixed to the current week that became "Sunday is 6 days away" on a
Monday with no plan at all — quiet at exactly the moment it mattered most. `checkinState`
reads the active plan's span, so a spent plan reports as due and overdue.

### The bug class, and the test that guards it

A state the user can enter and cannot act in. `app/plan/plan-screen.test.tsx` renders every
branch and asserts each offers at least one control, with `generating` exempted explicitly
because waiting is the only correct thing to do there. That test would have caught this.

## The integration suite had been red for two days

**2026-12-07** — Found while verifying the above: `tests/fallback.integration.test.ts` has
been failing since the principles module landed on 5 Dec. It asserts the fallback plan
produces no validator warnings, and the fallback now produces fifteen.

**The failure is mine and the cause is process, not code.** Adding a module that makes
`validatePlan` stricter changes what every existing plan validates as, and I ran only
`npm test` — which excludes the integration suite — for two days afterwards. The unit tests
were green the entire time.

The warnings are real, not stale assertions:

- Three exercises get no `target_weight` despite having a computed baseline, so the plan
  would show "no weight" for a lift the app knows the number for.
- Arms get no direct work at all.
- Core appears in every session, so it violates the consecutive-days principle six times
  over.

The fallback is deliberately plain — it exists so a failed generation does not leave
someone with no plan the night before training — but plain is not the same as violating the
app's own stated principles. Fixing it is tracked as the next item rather than folded in
here, because the check-in fix is what the user is blocked on and the two are unrelated.

Standing change: `npm test` is not sufficient verification after touching anything
`validatePlan` reads. Run `npm run test:integration` too.

## A detached promise cannot do the work on serverless

**2026-12-07** — Reported as "the week's been building for 1257 seconds and counting".

The check-in itself had worked: week 14 closed, week 15 created for 7–13 Dec, the check-in
notes and day overrides stored. What never happened was the generation. Two independent
failures, and the second is why it could not recover.

**1. The work was killed.** `requestPlan` created the row and then did
`void work.catch(() => {})`. The Server Action returns in milliseconds, the platform
freezes the instance, and the promise that was going to write the plan dies mid-flight.
Nothing writes the result and nothing writes a failure.

Generation is **107.5 seconds** measured on real data, so this was never going to survive
being orphaned. It also means `maxDuration` is load-bearing wherever it runs: Vercel Pro
defaults to 15s and caps at 300s, Hobby caps at 60s — **below the job**. The route handler
declares 300.

**2. It could not recover.** `reclaimStaleGenerations` existed, with a sensible threshold,
called from exactly one place: starting a *new* generation. The polling UI calls
`getGenerationStatus`, which never reclaimed. So the row stayed `generating` for ever, the
screen counted upwards, and the only thing that could have rescued it was an action the UI
will not offer while a generation is in flight. **A deadlock made of two reasonable
decisions.** Reclaiming on read closes it.

`STALE_GENERATION_MS` is now derived as `GENERATION_TIMEOUT_MS + 60s` rather than written
beside it. A generation still running a minute past the point it would have timed out
itself is not slow, it is gone.

The work moved to `app/api/plan/generate/route.ts`, which runs it inside a request that
stays open because the client is waiting. `startGeneration` no longer returns live work —
`runInline` is opt-in for tests and scripts, so no production caller can accidentally rely
on a promise nobody is keeping alive.

### And one more, caused by the first

While this was being fixed, the button was pressed again. A second week was created for the
**identical span**: week 15 as a draft and week 16 generating, both 7–13 Dec. Because the
status read returns the most recent row, the finished plan became invisible behind the
emptier one.

`decidePlanRequest` now refuses when anything is already `draft` or `generating`. The UI
guarded this by rendering a review screen instead of a check-in — but a guard that exists
only in the UI is not a guard, and a dead generation is exactly the state that puts the UI
and the database out of step.

Week 16 was verified empty — no plan, no prescriptions, no sessions — and deleted with its
duplicate check-in row.

### What this cost, and the rule

A plan was generated by hand from this machine to unblock the user, using the same
`generateWeekPlan` path, and written to week 15 as a draft. It worked and respected every
constraint in his notes. That is not a fix, it is a workaround that happened to be
available because the code is well separated.

The rule: **work that must outlive a response cannot be started by a Server Action.** It
belongs in a route handler with an explicit `maxDuration`, or in something queued. "Fire
and forget" on serverless means "forget".

## A regenerate destroyed the check-in it was regenerating from

**2026-12-07** — Reported as "there's something wrong with this whole generation of plan":
a week with no biceps at all, then after a regenerate, legs on Wednesday with PT on
Tuesday.

Neither was the model. The inputs were gone.

`PlanScreen` held `notes` in `useState("")` and built the day editor from
`day_preferences`, and **neither was ever seeded from the stored check-in**. So after any
page load the form's state was "no notes, your standing week". Regenerating sent that
state to `requestPlan`, whose upsert wrote it over the real `checkins` row.

What was lost, verbatim from the row before the overwrite: *"PT on Tuesday, travelling to
Chicago Wednesday afternoon… limited hotel gym for Friday. Travelling back Saturday so
taking that a rest day. I trained Monday already so prefill the Monday one with the
following…"* — plus a 4-day override of Mon/Wed/Fri 45 min and Sun 60. It became
`"Change from the last version: I need to get biceps in this week"` and all seven standing
days.

So the coach was never told PT was on Tuesday. Legs on Wednesday was not a violated rule;
it was a rule applied to information that no longer existed. Same for the session it put on
his travel day.

The code comment on that line said *"the editor still holds what was chosen"*. It was mine
and it was false the moment the page reloaded. **A comment asserting an invariant is worth
nothing next to a test that checks it** — `app/plan/plan-screen.test.tsx` now asserts the
form opens with the user's own words and the stored override.

Two fixes, because one is not enough for silent data loss:

- **The client seeds from storage.** `/plan` reads the latest `checkins` row and passes
  `savedNotes` and `savedDays` in; the stored override beats the standing preference.
- **The write merges.** An empty note or an empty day list no longer overwrites a stored
  one — an empty submission is far more likely to be state that never loaded than a
  deliberate erasure. The backstop matters because the failure is invisible and the thing
  being destroyed is the user's own words.

## Validation was advisory, so the user was the last line of defence

**2026-12-07** — The same report, second half. The first week contained no biceps work.
`validatePlan` said `[group-frequency] Biceps gets no direct work this week`, the warning
was stored next to the plan, and the plan shipped.

The loop was open: principles into the prompt, check the output, file the result, hand it
over. Nothing told the model it had failed, and nothing stopped the week being committed.
Every piece worked and the whole did nothing.

`generateWeekPlan` now retries **once** when a plan trips a *blocking* warning — a group
getting no direct work, or the same group on consecutive days — with the failed checks
handed back as an instruction rather than a note. Both classes are structural and both
restate a rule already in the prompt, so tripping one is an ignored instruction rather than
a judgement call.

What is deliberately not retried: weight disagreements and budget overruns.
`blockingWarnings` excludes them because they are frequently correct — the model is allowed
to override progression when the user's own stored rule says so, and it names the rule in
the note. Retrying those would retry nearly every plan.

Bounded to one attempt. Two generations is ~215s against the route's 300s budget, and a
model that ignores an explicit list of its own violations twice will not be argued into
compliance by a third. The retry is kept only if it fixes more than it breaks; a retry that
trips different rules is not an improvement.

**Verified on the restored check-in:** 89s, biceps twice on Friday, every major group at
least twice, legs kept clear of the day after PT, Saturday left as the travel rest day, and
zero blocking warnings.

### A smaller thing, noted not fixed

The four remaining warnings on that plan are all Monday's weights — a session the user had
already performed and asked to have prefilled. `validatePlan` compares every prescribed
weight against progression and does not know a day has already happened, so it reports
"Hack Squat has a 200 lb baseline but the plan says 190" about a set that was lifted at
190. Harmless but noisy, and it cannot be fixed by date alone because the day in question
is the first day of the week. Worth solving when prefilling a performed session becomes a
real feature rather than something done through the notes box.

## Activities belong in the check-in form, not the notes box

**2026-12-07** — Asked for directly, and the reason it matters had already been paid for.

The check-in said *"PT on Tuesday, travelling to Chicago Wednesday, hotel gym Friday"*. The
only place to put that was the free-text note. A later regenerate submitted an empty note,
which overwrote it, and the coach then scheduled loaded leg work on the Wednesday — against
a stored rule that says never to do that. The rule was fine; the information was gone.

**Prose is the right home for things with no shape** — soreness, a mood, a borrowed gym's
quirks. *"Tuesday is PT"* has a shape. Anything with a shape should be data, because data
survives being overwritten and reaches the parts of the system that compute rather than
read.

Each day in the check-in now carries `activities: [{kind, name, minutes}]`, with kinds
`pt | sport | cardio | walk | other`. PT is first in the picker because it is the one the
coach has a standing rule about.

**Activities are independent of `canTrain`, and that is the whole design.** A PT Tuesday
with no gym session is still load to program around. `stated.days` only ever carried
trainable days, so a rest-day activity had nowhere to live and vanished from the context —
which is why they are carried as `stated.plannedActivities`, keyed by weekday, separate
from availability.

The prompt renders them in two places: appended to a training day that also has one, and as
their own section for days with no session — *"Not gym days, but not rest either"* — with PT
annotated as a leg session for scheduling purposes.

Verified by rendering the real prompt: *"Tue: PT (45 min) — physical therapy. Treat it as a
leg session for scheduling purposes."* The regenerated week then put leg press on Sunday,
five days clear, and said why.

## The check-in has to be in memory across regenerations

**2026-12-07** — Raised as a principle after the data loss, and it is the right one: a
correction is **incremental**, so the context it corrects has to still be there.

Already fixed by seeding the form from the stored `checkins` row (see the regenerate entry
above), but worth stating as the rule rather than as a bug fix: **the stored check-in is the
source of truth for the next generation, and client state is a cache of it.** Any field the
form holds that is not seeded from storage is a field a reload silently blanks.

What still only lives in client state and should be watched: nothing, as of this change —
`notes` seeds from `savedNotes`, the day editor from `savedDays`, and the action merges
rather than replaces. The next field added to that form needs the same treatment.

## Editing a draft already exists, and should stay secondary

**2026-12-07** — Asked for: discard, swap, add, then regenerate. All four are already on the
draft review screen — `SessionCard` takes `onSwapExercise` and `onAddExercise`, and the
screen has "Rebuild with this" for a correction plus a discard.

Recorded because of the second half of the request, which is the more interesting half:
**reaching for those controls is a signal, not a feature to optimise.** If a user is
routinely swapping exercises out of a generated plan, the coach does not understand them and
the fix belongs in the context or the prompt, not in making editing faster. So the controls
stay where they are — available, not promoted — and a future version should count how often
they are used and treat a rising number as a defect in generation.

## Generation runs in stages, because the host caps a function at 60 seconds

**2026-12-07** — The project is on Vercel Hobby. A function is capped at **60 seconds** and
no setting raises it, so a single-shot generation — 89–108s measured — could never complete
there however the handler was written. `maxDuration = 300` was a fix for a plan this project
is not on.

The work is now a sequence of short calls, one per request, with progress persisted on the
row. Measured end to end on real data:

| step | stage | time |
|---|---|---|
| 1 | shape of the week | 28.8s |
| — | shape retry (when a check fails) | 35.0s |
| 2–5 | one session each | 15.6–19.9s |
| 6 | week note | 9.1s |
| | **slowest single request** | **35.0s** against a 60s cap |
| | total wall clock | 141s across 7 requests |

Three things made this work, and the first two are the interesting ones.

**The context moved into a cached system block.** It is byte-identical across every call of
one generation; an earlier version left it in `messages`, uncached, which cost 8k input
tokens *per call* and made a single session take 38.3s. Cached, the same session takes
10.2s.

**Effort dropped to `low` for the session stage.** Not a quality compromise — by then the
judgement is spent. The shape stage decided the split, the days, the budgets and the muscle
groups, so a session call is execution against an explicit brief. Measured side by side at
10.2s against 16.0s, with coaching notes of the same quality; the low-effort notes still
read *"Two weeks of 8/8/8/8 at 125 bought this"* and still name a substitution.

**Validation moved to the shape.** Group frequency and consecutive-day violations are
properties of the shape rather than of exercise selection, so they are checked after a
~20s call and retried there. The previous design validated the finished plan and retried
the whole thing — a hundred seconds of work discarded to fix a decision made in the first
thirteen.

### One model call per request, as an invariant

The first attempt put the shape retry in the same handler as the shape, and that request
took **68.8s** — over the cap, with both calls individually fine. The invariant is what
keeps every request inside the limit regardless of what a stage decides to do, so the retry
is its own step.

A consequence worth having: a step that *is* killed is now recoverable. Progress is in the
row, so the client's next call repeats one step rather than losing the week.

### A progress bar that went backwards

`stepTotal` inferred "did we retry" from whether warnings were present — and a successful
retry clears them, so the total went 7 → 6 mid-generation and the bar moved backwards. The
retry is no longer counted as a step: it replaces the shape rather than adding to the week,
and it reports step 1 twice. A bar that pauses is honest; one that reverses is a bug the
user can see.

The `Generating` screen also stopped guessing. It used to infer a stage from the clock —
*"if elapsed < 8s we must be reading the logs"* — which was a guess dressed as information
and had no way to be right once the work became a sequence. The server now says which step
finished out of how many.

## A test account, because Google-only cannot be handed to anyone

**2026-12-07** — Asked for: a test user and a link to send.

Google stays the front door and the primary button. A collapsed email-and-password form
sits under it, because a test account has to be an account somebody can be *given*, and a
magic link is not a reliable fallback here: Supabase's verify endpoint can return the
session in a URL **fragment**, and `/auth/callback` runs on the server, where fragments
never arrive.

Deliberately **no sign-up** — accounts are created by an admin script, which keeps this from
becoming an open registration surface on a four-person private app. The error message is
Supabase's own: distinguishing a wrong password from an unknown account would leak which
addresses exist.

The account is created **un-onboarded and with no exercises**, which is the point: going
through onboarding is the path being tested, and it is the path that seeds the library. The
password is generated rather than chosen, so it never reaches a shell history or a commit.

## A reported duration beats the timer

**2026-12-07** — Monday's session was performed in the morning and ticked off in the
evening, so the timer measured the *logging*: `active_ms` 27,332 — 27 seconds — against a
real session of 41 minutes.

Three readers computed duration separately and none handled it. The Lift and Review screens
read `active_ms` alone. The coach's derivation preferred `active_ms` and fell back to
`reported_duration_min`, which never fired here because `active_ms` was present and wrong.

`lib/session/duration.ts` now owns the rule, and the precedence is **inverted**: a reported
duration always wins. It is only ever set deliberately, by someone correcting the record,
and a correction that loses to the thing it is correcting is not a correction. The timer is
the fallback for the ordinary case where nobody had to say anything.

Two smaller calls inside it. A timer value under thirty seconds returns **null**, not zero —
"0 min" on screen reads as a broken number where null reads as unknown, which is true. And
`active_ms` is never overwritten to force the right answer: it is generated from
`started_at` and `ended_at`, so moving `ended_at` forty-one minutes later would claim the
session ran until a time it did not. Two different facts, kept separately — the same
reasoning as the original `reported_duration_min` decision for imported history.

Monday is now 41 minutes, with its timestamps untouched.

## The daily log followed the screen, not the day

**2026-12-07** — Three bugs reported together, all in the same block, and they had three
different causes.

**The activity vanished after saving.** It saved every time — `cardio / Interval run / 20
min` was in the database throughout. `onDone()` only closed the form; nothing re-read the
server, so the new row was invisible until a manual reload. The taps now call
`router.refresh()`, and a failed tap puts the button back rather than leaving it selected,
because a screen people trust as a record must not claim a save that did not happen.

**Protein and calories stayed selected when the day changed.** `useState(protein)` reads
its prop once, on mount — so no new prop could ever replace it. The caller now passes
`key={date}`, which is React's own way of saying "this is a different thing now", and is
why there is no effect in there syncing state to props.

**Every day showed today's data.** The queries were `eq("date", today)`, so the day strip
was a lie: selecting Saturday showed today's protein, and a tap meant for Saturday was
written to today. Nutrition and activity are fetched by date range like the plan and the
sessions, and the screen hands the selected day's slice down.

Three consequences worth stating:

- **The logging actions take a date**, and refuse a future one on the server — a Server
  Function is reachable by direct POST, and there is no such thing as what you ate
  tomorrow. A future day renders as read-only rather than offering controls the server will
  reject.
- **The block names the day when it is not today.** A row of selected buckets is
  indistinguishable from today's whichever day is open, which is exactly how the old
  version misled.
- **Weight stays pinned to today, and now only appears on today.** It is one number asked
  for once a day and `logWeight` has no date to write to. Showing "today's weight" under
  Saturday's card would be a control that lies about what it does, so it is absent instead.
  Back-filling a weigh-in is a separate feature, not a side effect of this fix.

## The strength section was the same eight rows, twice

**2026-12-08** — Noticed from use: the tabbed detail panel and the frequency bar chart were
both *one row per muscle group*. The panel carried the lift, its weight and its growth for
two or three groups at a time; the chart carried frequency for all eight. Half the
information was behind a tap, the other half was somewhere else, and nothing on screen
explained why they were separate things.

Merged into one table. Every group, always visible, with **sessions, strength and growth on
the same line** — which is the shape the user proposed and is better than either half:

```
Back + Arms
  Back       Wide Grip Lat Pulldown   140   −5 lb · best 155   ▓▓▓▌ ·|  1 /2
  Biceps     Incline DB Curl           20   held · best 22.5   ▓▓▓▓▓·|  0.8/1
  Triceps    Tricep Extension          70   −10 lb · best 80   ▓▓▓▓▓·|  0.8/1
```

Three consequences, each a small improvement that fell out rather than being designed:

- **The tab state is gone**, and so is the "open the worst column first" heuristic that
  existed to make a hidden panel useful. Nothing is hidden, so nothing needs choosing.
- **The three cards stopped being buttons.** The panel they opened no longer exists, and a
  control that looks pressable and does nothing is worse than a card that never pretended.
  They stay as the rollup, which is the job they were actually doing.
- **The screen is no longer a client component.** That selection was the only state it
  held, so Review renders on the server now — one less JavaScript bundle on the slowest
  screen in the app.

The thirds-of-the-body grouping survives as the table's section headings rather than as
tabs. That grouping is the reason the section exists — the original ask was to stop
building a back without a chest — and a flat list of eight makes that as hard to see as no
grouping at all.

The peak is printed only where the lift is below it. Beside a lift already at its best it
says the same thing twice.

## A group row opens onto all of its lifts

**2026-12-08** — The row reports one lift, the representative one, and that was the whole
picture a group had — even though `summariseMuscleGroups` always knew about every lift in
it. Chest's representative is Incline Bench, but Flat Bench is the more interesting number
some weeks, and Shoulders has a real question between Lateral Raise and DB Shoulder Press.

Each row is now a `details` that opens onto a lift picker, a sparkline of the selected
lift, its baseline sentence and what progression prescribes next. Live, with no invented
options:

```
Chest      default "Incline Bench (BB)"   also Cable Fly / Pec Deck, Chest Press, Flat Bench
Shoulders  default "Lateral Raise"        also DB Shoulder Press, Rear Delt Fly, Face Pull
```

Four decisions inside it:

- **Only lifts with history appear.** A picker option with no line behind it is a dead
  option, and the "find it" state on the row already covers a lift never performed.
- **The representative lift leads**, whatever its volume. Cable Fly has more recent sets
  than Incline Bench in Chest, but the row's summary line is about the representative one,
  so the picker opening on anything else would contradict the number directly above it.
- **The chevron only appears where there is something to open.** On a group with nothing
  logged — Core — the row stays flat. An affordance on a row that opens to nothing is a
  worse lie than no affordance.
- **`details` for the open/closed half, a client component only for the picker.** Review
  stopped being a client component when the old tab state went away, and this trades a
  little of that back on purpose: a chart you can switch needs state somewhere, and a
  sixty-line leaf is cheaper to understand than a CSS-only radio-and-`:has()` contraption
  doing the same job invisibly.

`Spark` moved to `components/spark.tsx` so the server rows and the client leaf can share
one chart rather than growing two.

## A summary with `display: flex` does not open on iOS

**2026-12-08** — Reported as "it works on laptop but the click doesn't work on mobile".

Both `<summary>` elements in the app carried Tailwind's `flex`, because the row needed to
lay its contents out. On desktop that is fine. **On iOS Safari, changing a summary's
`display` away from its default `list-item` removes the native click-to-toggle behaviour
entirely** — so the Review rows expanded on a laptop and did nothing at all on the device
this app is built for.

The fix is to leave `display` alone and lay the contents out in a child element. The marker
then has to be hidden in three places rather than one: `list-style: none` covers Chrome and
Firefox, `::marker` covers the standard, and Safari draws its own
`::-webkit-details-marker`. That lives in one `summary.disclosure` rule in `globals.css`
rather than being rediscovered per component — the Lift screen's week note had the identical
bug and was fixed by the same rule.

**This is the kind of defect no test here could have caught**, and that is the part worth
recording. The markup was valid, the component rendered, every assertion passed, and a
desktop browser behaved correctly. So the test now asserts the *cause* rather than the
effect: no summary may carry a display-changing class, and every summary must use the shared
reset. Checking a property that cannot be observed in the test environment is the only
defence available.

## One group open at a time, with no state

**2026-12-08** — Asked for alongside the mobile fix. Each row's `<details>` now carries
`name="muscle-group"`, which is the HTML exclusive-accordion feature: opening one closes
the rest, natively.

Chosen over lifting state into a client component because that would have made the whole
table interactive to coordinate something the platform already does — and Review was
deliberately moved back to server rendering two commits ago. Where a browser lacks support
the fallback is several rows open at once, which is exactly the previous behaviour:
degraded, not broken.

## The gate is one command now, because reading it wrong cost two days

**2026-12-08** — Two failures in one week were about *seeing*, not about code.

A stale assertion sat red for a day. The precedence of reported duration over the in-app
clock was inverted deliberately, and the test asserting the old order was left behind — but
the gate had been run as `npx tsc --noEmit && npx eslint . && npx vitest run | tail -3`,
and `tail -3` printed the timing line while hiding the failure above it. The commit message
said the suite passed. It did not.

An integration test sat red for two days. `npm test` excludes that suite by design, so a
green unit run read as a green project, and the fallback plan shipped fifteen validator
warnings nobody saw.

`npm run gate` runs typecheck, lint, unit and integration, prints a tick or a cross per
stage and a verdict at the end, with **no pipes and nothing truncated**. Integration is
skipped loudly when `.env.local` is absent, so a green run never implies more than it
checked.

The lesson is narrower than "run your tests": **a verification step whose output you
truncate is not a verification step.** Both failures came from a command that reported
success while something inside it failed.

## The fallback plan obeys the principles now

**2026-12-08** — Red since 5 Dec, fixed as part of the cleanup rather than left as a known
failure. Fifteen warnings down to zero, and four separate defects behind them:

- **A known baseline was written as no weight.** `establish_baseline` covers two states —
  a lift with a weight on record whose rep range has not been cleared, and a lift with no
  history at all — and treating both as "no weight" sent the user to rediscover numbers the
  app already knew. **The same trap, hit a second time**: it was fixed in the prompt in
  November and the fallback had its own copy of the mistake.
- **Core appeared in every session**, putting it on up to seven consecutive days and
  breaking the consecutive-day principle six times in one week. Every other session now.
- **Arms got no direct work at all** — the accessory list filled with chest and shoulder
  work and squeezed them out. One arm accessory is now picked first on each push and pull
  day. The first attempt put the whole arm list first and produced a push day of one bench
  press and three tricep pushdowns: an arm slot became an arm session, which is worse than
  the bug.
- **An anchor landed on every session regardless of pattern**, so Lateral Raise appeared on
  the pull day and put Shoulders on consecutive days. An anchor is a lift that must appear
  twice in a week, not one that belongs in every session.

Rear delts also left the pull day. Rear delts after a pressing day is ordinary good
practice, but the principles work at group level and "Shoulders on consecutive days" is
something they report. A fallback has no business breaking a rule the real planner is held
to, and the honest fix is for the basic plan to stay basic rather than for the principle to
grow a special case it cannot check.
