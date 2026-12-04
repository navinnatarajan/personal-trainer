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
