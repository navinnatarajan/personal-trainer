# Pick up here — 2026-12-04

Written to close the day with credits running low. Everything below is committed and
pushed; nothing is half-built.

## State

| | |
|---|---|
| Migrations | 19, all applied live |
| Tests | 196 unit, passing; `tsc` and `eslint` clean |
| History | 25 sessions, 239 set_logs |
| Deployed | `main` → Vercel |

## Shipped today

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

## Next, in order

1. **Wire the Lift mockup into `app/page.tsx`.** Biggest remaining UI job. The mockup is
   the spec: one detail card driven by a seven-day strip, week grouped into up next /
   missed / done / free, check-in reminder. Note the check-in CTA only appears on or after
   the day — no dead control before it.
2. **Wire `docs/design/review.html` into `app/review/page.tsx`.** Derivations already exist
   and are tested (`lib/coach/muscle-balance.ts`); this is presentation only.
3. **Protein and calorie taps** on Lift. `lib/nutrition/buckets.ts` is built and tested and
   has no consumer yet — this is the consumer. Four protein buckets in grams, three calorie
   buckets against the day's target. Store the bucket, never a midpoint.
4. **Activity logging.** New table. The payoff is bigger than the feature: it finally gives
   the coach his **PT days**, which the stored rule *"never schedule leg press the day after
   PT"* has never been able to use because `user_activities` is empty.
5. **`findNeglectedMuscleGroups` into the prompt.** The derivation exists and is tested; it
   is not yet rendered into the context block. One call site.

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

- **PT days.** The stored correction rule cannot fire without them, and two Tuesdays in the
  export is not a schedule. Guessing causes real harm, since the rule governs leg press.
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
