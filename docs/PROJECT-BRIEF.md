# Saturday Fitness — project brief

**Source material for a CV, portfolio entry or interview.** Written to be fed to a writing
assistant, so it is deliberately a dossier of verifiable specifics rather than finished
prose: facts, numbers, decisions and their reasoning. A model will write better bullets from
this than from text that has already been summarised once.

Everything here is checkable against this repository. Nothing is rounded up.

---

## 1. What it is, in one paragraph

An AI personal trainer web app that generates a week of training from what the user actually
lifted, logs sessions at the rack, and reviews progress against stated principles. It
replaced a three-surface manual workflow — a chat with an AI, a hand-written HTML tracker,
and a spreadsheet passed back and forth by copy-paste — with one application. Built solo in
ten weeks alongside a full-time job, using Claude Code as the implementation partner.

**Scope honesty:** four intended users (the author and three friends). It is deployed and in
real use by the author, with a second test account provisioned. It is not a product with
customers, and nothing below claims otherwise.

---

## 2. Measurements

Taken from the repository on 8 December 2026.

| | |
|---|---|
| Duration | 27 Sep – 8 Dec 2026, ~10 weeks |
| Commits | 106 |
| Application code | ~22,500 lines (`app/` 8.3k, `lib/` 11.6k, `components/` 2.7k) |
| Database migrations | 26, all applied to production |
| Tests | 387 unit, 51 integration |
| Documented decisions | 44 in `DECISIONS.md`, 10 feedback entries in `FEEDBACK.md` |
| Docs | ~8,400 lines |

**Stack:** Next.js 16 (App Router, Server Actions, Server Components), TypeScript, Supabase
(Postgres 17, row-level security, `security definer` RPCs), Anthropic API with structured
outputs and prompt caching, Vercel, Tailwind, Vitest.

---

## 3. Product decisions, with the reasoning

These are the author's calls. They are the most useful material here, because they are what
distinguishes directing a build from operating a tool.

**Cut a metric because it was not actionable.** Total weekly volume was removed from the
dashboard: *"that metric doesn't mean anything to a normal person."* The standing rule that
came out of it — prefer numbers that change what you do next — later removed set counts and
staleness from the review screen too.

**Refused free plan regeneration.** The original design let a user regenerate a week until
they liked it. Rejected on the grounds that it turns the plan into a slot machine — reroll
until Thursday is not leg day — which costs real money per spin and undermines the
progressive-overload discipline the app exists to enforce. Regeneration now exists only
before a plan is committed, or behind an explicit correction.

**Designed the protein input around the user's arithmetic, not the data model.** A yes/no
target was rejected because 160 g against a 190 g goal is still a good day. Percentage
buckets were rejected too: *"needs to be converted to grams otherwise the user would be
doing the math of 90% of 190."* The result is four buckets rendered as gram ranges computed
from that user's own target, and stored as buckets — never as a reconstructed midpoint,
which would invent a number nobody gave.

**Separated structured input from prose.** After a regenerated plan scheduled leg work the
day after physical therapy, the diagnosis was that "PT is on Tuesday" had only ever lived in
a free-text box and had been overwritten. The call: *prose is for things with no shape —
soreness, a borrowed gym, how a week felt. Anything with a shape should be data.* Day
availability, session length and non-gym activities became structured per-day inputs.

**Treated a workaround as a defect signal.** On being offered faster tools for editing a
generated plan: keep them, but *"I don't want this to be the default — if I'm doing that it
means the coach doesn't understand me or isn't prescribing the right info, which is a major
red flag."* The controls stayed unpromoted, with a note that a rising usage count should be
read as a generation defect rather than a feature to optimise.

**Deferred features deliberately, with triggers.** Voice input, body-fat tracking, calorie
photo logging, calendar sync and gamified "lock-in" periods were each deferred as recorded
decisions rather than vague maybes. The lock-in deferral is the sharpest: the core app was
what feedback was being gathered on, and adding a feature whose shape was still unclear
would have made that harder, not easier.

**Specified the programming rules as a table, then found the missing variable.** Supplied
the days-per-week → split mapping (3 days full body, 4 upper/lower, 6 push/pull/legs ×2),
then identified that it was incomplete: *"someone would train 3 days but only 30 mins isn't
going to be enough for full body."* Session duration became a first-class input to the
recommendation.

**Reframed the review screen around outcomes and behaviours.** Replaced an
inputs/outcomes split with: outcomes are strength and body composition, behaviours are
consistency in the gym and outside it. Outcomes lead because they are what someone opens the
page to find out; behaviours follow as the answer to why.

**Noticed redundant UI by using it.** Spotted that two separate components on the review
page were the same eight rows rendered twice, half of them hidden behind a tab, and proposed
the merge: one row per muscle group carrying sessions, strength and growth.

**Security judgement, unprompted.** Asked whether secrets would be exposed before the first
push. Chose a 30-day API key expiry over "never" for a first deployment. Kept personal health
data out of version control by explicit decision.

---

## 4. Architecture decisions worth explaining in an interview

**Rules in code, judgement in the model.** Anything deterministic — double progression,
session timing, adherence arithmetic, capacity maths — is computed in TypeScript and
unit-tested. The model is given those results as fact and asked only for what it is good at:
exercise selection within constraints, session sequencing, and the coaching notes. A silent
bug in progression destroys trust in the app, so progression is never left to a model.

**Staged generation to fit a hard platform limit.** The host caps a serverless function at
60 seconds; a single-shot generation measured 89–108s. Rather than upgrade the plan, the work
was split into one short model call per request — the week's shape (~29s), then one session at
a time (~16–20s), then the coaching note (~9s) — with progress persisted on the row. Slowest
single request: 35s. Two measured findings made it work: moving the context into a *cached*
system block cut a session call from 38.3s to 10.2s, and dropping effort to `low` for session
calls cost nothing in quality because the shape stage had already made every real decision.
A killed step now costs one step instead of the week.

**Validation as a closed loop, checked at the cheapest point.** The app's training principles
are objects carrying a statement, a rationale and up to two checkers — one that runs against
a generated plan, one against what was actually performed — so the same sentence guides design
and reviews reality, and no principle can be prose that nothing tests. When a plan breaks a
structural rule it is regenerated once with the failed checks handed back as an instruction.
That check runs on the week's *shape*, because group frequency and consecutive-day violations
are properties of the shape rather than of exercise selection — a failed check costs a 20s
call instead of discarding two minutes of work.

**Row-level security on every table**, with the service-role key confined to server code, and
mutations that need to enforce invariants implemented as `security definer` RPCs — for example
skipping a prescribed day is refused if sets are already logged against it, because a day both
trained and skipped makes adherence uncountable and nothing downstream would report an error.

**A local Postgres harness** applies every migration with `--single-transaction` to match the
deploy path, then asserts behaviour — including that each RPC *refuses* what it should. Schema
is versioned SQL in the repo, never clicked together in a dashboard.

---

## 5. Engineering judgement: bugs worth describing

Interview material, because each one is a class of failure rather than a typo.

**An absence of data is not a fact about the user.** The app's history ended in September, and
the coach was told *"you have not trained since September"* rather than *"the app has nothing
logged since September"*. It generated a week at two-thirds of real working weights. The same
error recurred twice more in different clothes.

**A discarded error is worse than a crash.** A query failing with PostgREST's ambiguous-embed
error had its error dropped and only its data destructured, so in-session exercise swaps
rendered as nothing — and a real workout was logged against exercises that had been replaced.

**A test that passes against the wrong input proves nothing.** A muscle-group derivation
reported every group as never-trained and its test passed, because the assertion was true of
an empty history.

**A derivation nothing renders does not exist.** Two tested, passing derivations had no call
site for days. CI was green the entire time and the features were absent.

**Work that must outlive a response cannot be started by a Server Action.** Generation ran as
a detached promise; the platform freezes the instance when the action responds, so the work was
killed with no trace and a screen counted to 1,257 seconds on a job that takes 108. Compounded
by a stale-row reclaim that only ran when *starting* a generation — a deadlock built from two
individually reasonable decisions.

**A regenerate destroyed the input it was regenerating from.** Form state was never seeded from
storage, so after any page reload a regeneration submitted an empty note and default
availability, which overwrote the real check-in. The resulting plan looked like model failure
and was data loss.

**A check whose output you truncate is not a check.** A stale assertion survived a day because
the gate was piped through `tail -3`, which printed the timing line and hid the failure. Fixed
with a single `npm run gate` command: no pipes, nothing truncated, integration included, and
skipped loudly rather than silently when secrets are absent.

**A defect that only exists on the target device.** Both disclosure widgets used a `<summary>`
with `display: flex`, which iOS Safari will not toggle. Valid markup, passing tests, correct
desktop behaviour, and the feature did not exist on a phone. The test now asserts the *cause* —
no summary may carry a display-changing class — because the effect cannot be observed in the
test environment.

---

## 6. Working method

Worth describing because it is the transferable part.

- **Decisions recorded with their reasoning, including the mistakes.** 44 entries, each naming
  the alternative rejected and why. Several record a correction to an earlier entry.
- **Docs updated in the same commit as the change**, as a standing rule. Documentation written
  later is reconstruction.
- **Commit messages carry the *why*,** including trade-offs rejected.
- **Verification by proof, not assertion.** Row counts queried against the live database,
  unauthorised writes attempted to confirm row-level security denies them, prompts rendered and
  read rather than assumed, generation timings measured before the architecture was chosen.
- **Real data, never placeholders.** Design mockups were generated from the live database, which
  caught four structural bugs that reading the source had not.
- **Tested on the actual device, mid-workout.** Several defects — prefilled values not
  committing, a non-functioning disclosure on iOS, a reminder that went quiet when it mattered
  most — were found by using the app in a gym, not in a browser.

---

## 7. Framing the Claude Code collaboration honestly

The defensible claim is **direction, not authorship**. The code was largely AI-generated; the
product and architecture decisions, the pressure-testing, and a material share of the defect
discovery were not.

Evidence for that, all in this repository:

- The author rejected the free-regeneration design, the non-actionable metric, the percentage
  protein input, drag-to-reorder and exercise thumbnails — each with a reason that held up.
- The author identified the missing variable in the split recommendation (session duration),
  the redundancy on the review page, and the correct framing of structured input versus prose.
- Several bugs were found by the author using the app on a phone in a gym, where the
  implementation had reported success.
- `FEEDBACK.md` records cases where the author's call was better than the proposal, and why.

Suggested phrasing to build from, rather than to use verbatim: *directed an AI-assisted build
end to end — owning the product decisions, the data model and the solution architecture, and
holding the implementation to measured verification rather than claimed success.*

What not to claim: that it has users beyond the author, that it generated revenue, or that the
code was hand-written.
