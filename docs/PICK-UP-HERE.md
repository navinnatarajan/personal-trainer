# Pick up here — 2026-12-08

Everything below is committed and pushed; nothing is half-built.

## State

| | |
|---|---|
| Migrations | 26, all applied live |
| Tests | 373 unit, `tsc`/`eslint` clean. **One integration test is red** — fallback, see below |
| History | 25 sessions, 239 set_logs |
| Deployed | `main` → Vercel |

## Read this first

**Next up: the coach engine validation.** He is writing a document of coaching rules to run
the engine against. Nothing to build until it arrives — the job will be reading his rules
against `lib/coach/principles.ts`, `lib/coach/rules.ts` and the system prompt, and saying
honestly which are already enforced, which are only described, and which conflict.


**Week 15 is a draft waiting for review**, regenerated 7 Dec with Friday at 30 min for the
hotel gym and PT entered as structured data rather than prose. Mon prefilled / Wed upper /
Fri hotel 30 min, DBs and cables only / Sun legs + back width. Biceps twice, leg press five
days clear of PT, Thursday rest explained. Zero blocking warnings; the four remaining are
Monday's already-performed weights.

**The check-in now collects activities per day** — PT, sport, cardio, walk, other — on every
day, training or not. That was asked for, and it is also the fix for the bug that caused the
bad plans: PT Tuesday could previously only be typed into the notes box, and a regenerate
overwrote the note. `activities` are independent of `canTrain` because a PT rest day is
still load.

**Still unverified by a human: the whole flow through the app.** Every plan that exists was
generated from a dev machine. Press the button and watch it.

**The Hobby cap is solved, not worked around.** Generation runs in stages, one per request:
shape (~29s), one session each (~16–20s), week note (~9s). Slowest single request measured
**35.0s against the 60s cap**; 141s total across 7 requests. Progress is persisted on the
row, so a killed step costs one step rather than the week. Invariant to preserve: **one
model call per request** — the first attempt put the shape retry in the same handler and
that request took 68.8s.

**A test account exists**, un-onboarded on purpose so it exercises onboarding and the
library seed. Credentials are not in this repo; ask, or reset with the admin API. `/login`
now has a collapsed email form under the Google button — no sign-up, admin-created accounts
only.

## Shipped 6 Dec

**The check-in flow, fixed** (`0024`). Two stacked bugs, both from one cause: a single code
path served "rebuild this week" and "check in for next week", which want opposite things
from the same inputs. The judgement moved out of the Server Action into
`lib/coach/plan-request.ts` as a pure function tested with the live numbers — it was wrong
in two ways at once precisely because it lived somewhere no test could reach. See DECISIONS.

**Skipping a day.** `skip_planned_session` / `unskip_planned_session`, a control on the Lift
detail card, a `skipped` day state, and the skip plus its reason rendered into the coach
prompt as a decision rather than a failure. The RPC refuses a day that already has logged
sets. A deliberate skip and a day that keeps being missed are opposite signals, and the app
could not tell them apart.

**A global exercise library, and a new user can get one** (`0022`). This was the blocker
under all three December questions: no code path gave a new user any exercises, so the
coach prompt's library block rendered empty while still telling the model to use those
names exactly. `exercise_library` holds 61 movements, global and migration-only;
`seed_exercise_library()` copies them for the caller and declines if they already have a
library. Onboarding calls it **before** the exclusions step, which was itself silently
broken for new users — exclusions are an UPDATE matched on name, so with no rows every
"won't do" they ticked was discarded.

Proven end to end against the live database with a throwaway user, which is the exact path
a new person takes: 0 exercises, sign in, RPC returns 61, second call returns 0, none of
the existing user's rows visible, user deleted and the rows cascaded. The existing
library stayed at 37 throughout.

**Review is outcomes then behaviours.** Strength and composition first, consistency and
nutrition after. Weight sits beside body fat. Frequency against target is a bar per muscle
group with the target as a tick, replacing eight near-identical sentences — and it is no
longer called "your principles", because the targets are the app's.

**The tab lag was a missing `loading.tsx`.** Measured: `/review` spends 283 ms in the
database, which is not slow — but with no loading boundary App Router blocks on the server
render, so a tap looked like nothing happening. Every route has a skeleton now. The
remaining win is `/review` calling `assembleCoachContext` for four of the nine queries it
runs; see DECISIONS.

**Review's strength cards are visual.** Each names its lift, shows the change since the
first logged session, and charts every top set with the all-time best as a dashed line.
`42 sets · stalest 16d` is gone. The three verdicts moved from a stack at the top to the
foot of the section each answers.

Worth knowing before reading your own screen: start-to-now is **−5** on Lat Pulldown and
**0** on Incline Bench, because the first logged session is where the spreadsheet import
begins — mid-journey, three weeks before the injury. Both lifts were rebuilt from a layoff
and are 10–15 lb off their best. That is why the peak and the series are on the card.

**Weekly constraints are a real input** (`0023`). Days and session lengths are captured at
the check-in, prefilled from `day_preferences` and editable for the week only. Verified
live: an override of two 40-minute days drops `sessionsPerWeek` from 4 to 2, recomputes
capacity to 30 sets, tells the model the days are this week's and not a habit change, and
leaves `day_preferences` byte-identical. A different week number is unaffected, and an
override with no days asks for a rest week explicitly.

**Plan lost its duplicate.** The week note is on Lift, collapsed under the hero card, and
the committed state no longer repeats the session list. The draft review still shows the
full plan, because that is where a week gets approved.

**The tab bar is tappable.** 56px targets and `env(safe-area-inset-bottom)` padding, with
`viewportFit: "cover"` so the inset resolves at all. Needs his eyes on a real phone.

**Glutes exists as a muscle group** with 7 movements, and is checked as a secondary group.
The checkers now take `availableGroups` so a gap the user has no movement for is not
reported as a planning failure.

## Shipped 5 Dec

**The training principles, as a module rather than prose.** `lib/coach/principles.ts` holds
five principles, each carrying its statement, its reasoning, and up to two checkers:
`checkPlan` runs against a generated plan, `checkActual` against what was performed. The
same sentence therefore guides design and reviews reality, and no principle can be
aspirational text that nothing tests. Nothing blocks — findings are warnings the model is
told to answer, because a hard block on frequency makes a three-day week unplannable.

**Sessions per week, and the split table as data.** `lib/coach/splits.ts` encodes the
days→split mapping he supplied, plus the capacity maths that session duration forced:
a 30-minute session fits about four exercises, so three short days is 36 sets against a
40-set floor for the primary four. The callout says so and costs the fix ("add one more
day → 54") rather than just objecting. Overridable, as asked.

**Lift and Review both wired** from their reviewed mockups, replacing the scrolling text
with a seven-day strip and one detail card. Any day is selectable, so Friday's session can
be done on Thursday.

**Protein, calorie and activity logging** (`0021`). Taps, not number entry. Buckets store
as buckets — no reconstructed midpoints anywhere.

**The two derivations that existed but nothing rendered** are now wired:
`findNeglectedMuscleGroups` into the coach prompt, and `checkActual` onto `/review`. Both
were proven by running them against the live database, not by a passing test.

## Shipped 4 Dec

**Three bugs from the gym session.**

- **Swap and add appeared to do nothing.** The writes were always correct; the *read*
  failed. `session_exercise_changes` has two foreign keys to `exercises`, so a bare
  `exercises(...)` embed is ambiguous and PostgREST rejects the whole query with PGRST201 —
  and `page.tsx` discarded the error, so changes came back null and a real session got
  logged against exercises he had swapped away. Embeds are named now and all three queries
  on that page throw rather than returning empty.
- **Audio removed** entirely, by request. `lib/audio` deleted, spoken recap gone. Tone
  stays, because it still shapes the coaching notes and the week note.
- **Lift offered to start a finished session,** because it never read the `sessions` table.
  It now shows "See the recap" with elapsed time, or "Resume session" mid-session.

**Session dating fixed.** `start_session` copied `planned_sessions.date` onto the session
row, so Friday's prescription done on Thursday recorded a *Friday* session — and attendance,
days-since-trained and performed order all inherited the error. It now records the user's
local today. Proven: a session scheduled for 11 Dec, started on the 4th, records the 4th.

**Plan-phase swap and add** (`0018`). An overlay over `raw_plan`, never an edit of it, since
`raw_plan` is the audit trail. `applyPlanOverlay` is one pure function used by both the
display and the commit path — an integration test asserts they produce an identical plan,
because if they diverged the user would approve one week and the app would commit another.
Draft plans only, enforced in the database.

**Daily weight logging** on the Lift screen. Pure parsing with tested rejections, upsert on
`(user_id, date)`, date from the user's timezone. Renders on the rest-day branch too.

**Two mockups, both reviewed to a close.**

- `docs/design/review.html` — `npm run mockup:review`
- `docs/design/lift.html` — `npm run mockup:lift`

Both are generated from the live database, which caught four structural bugs that reading
the source did not: fabricated weekday labels, a seven-column grid on a four-day week, an
unplanned session invisible to a plan-scoped query, and a chip whose radio had no card.

## Open design questions, analysed

`docs/PLAN-lockins-goals-and-navigation.md` — the Plan tab's redundancy, lock-in periods,
and whether the app works for a woman. Three recommendations with the evidence behind them.
The headline finding is unrelated to any of the three questions as asked: **no code path
gives a new user an exercise library**, so user number two of any sex onboards into an
empty one and plan generation cannot work. Verified four ways, including by rendering the
real prompt against an empty library.

## Next, in order

1. **Run the check-in.** See "Read this first". Nothing else matters until that works for
   a human rather than for a test.
2. **A second user onboarded.** The library path is built and proven end to end on a
   throwaway account; what is untested is a real person going through onboarding and a
   first plan with no history, where every lift is `establish_baseline`.
3. **`/review` stops calling `assembleCoachContext`.** Nine queries for four things it
   uses; roughly halves the page's database time. Contained, and measured in DECISIONS.
4. **`Glutes` promoted by goal** — the `glute_focus` goal plus goal-dependent tiering, so a
   glute-priority user gets two sessions a week and a capacity floor that budgets for it.
   The library and the secondary tier are already in place.
5. **Plan becomes a flow** launched from Lift's check-in row rather than a tab, freeing the
   fourth slot. Deliberately after the check-in feedback.
6. **Lock-in periods**, as their own release with gamification. Parked by the user.

## Deferred with reasons

- **Reminders** in any form. `.ics` first when it happens: no backend, works on phone, and
  it joins up with `day_preferences.usual_time`, which exists for that.
- **Anatomical figures** on the dashboard. Three hand-authored attempts all read as
  cartoons; options are licence real artwork, find an openly licensed muscle map, or do
  without. Doing without costs little — the imbalance is legible from the numbers.
- **A coloured top bar.** Recommended against: the top line is two labels rather than
  navigation, the page already spends its boldness on the sage card, and chrome lives in
  the bottom tab bar.

## Open questions for him

- **Done before Up next?** He listed completed first; the lists currently lead with Up next,
  on the grounds that this screen's job is getting from the door to the first set.
- **Starred lifts for Biceps and Triceps** were proposed and accepted (Incline DB Curl,
  Tricep Extension) — confirm they still look right once the dashboard is real.

## Two things only he can supply

- **PT days** — but the app can now receive them. `activity_log` exists, PT is first in the
  picker on Lift, and the prompt renders logged activity as weekday + how long ago. The rule
  *"never schedule leg press the day after PT"* fires as soon as he taps a PT day. Still do
  not guess the dates: the rule governs leg press and a wrong guess causes real harm.
- **Whether 2 Dec's numbers are recoverable.** It is recorded as attendance only.

## Gotchas worth not rediscovering

- A migration verified by `./scripts/verify-schema.sh` is **not** thereby deployed. Run
  `npx supabase db push`.
- Local `npm run build` fails on `next/font/google` — this machine cannot reach
  `fonts.gstatic.com`. Environmental; Vercel builds fine.
- The free Supabase tier pauses after 7 idle days. Symptom is `NXDOMAIN`;
  `npx supabase projects list` showing `status=INACTIVE` is the quickest confirmation.
- Mockups run under `vite-node`, not `node`: node's ESM resolver rejects the extensionless
  imports TypeScript uses.
- Backticks inside a template literal terminate it. An HTML comment containing a word in
  backticks cost twenty minutes.
- `assembleCoachContext` takes `(db, opts)` with `opts.userId`, not `(db, userId, opts)`,
  and it truncates history to `windowWeeks`. Any derivation that asks for a longer window
  than the context loaded reports the missing sessions as missing training. Read the window
  from `ctx.windowWeeks` rather than writing a literal.
- History dates arrive as `Date`, not strings. `String(d).slice(0, 10)` yields `"Mon Dec
  07"`, which compares and sorts as garbage without throwing.
