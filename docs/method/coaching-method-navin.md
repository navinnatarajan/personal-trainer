# Coaching Method — Navin
### How the personalization was built, and how to rebuild it in an agent

**Compiled 28 November 2026**, covering 24 August – 28 November 2026 (14 weeks).
Written for an engineer or an agent building a coaching system. It is the complement to the factual context export: that document says *what is true about Navin*, this one says *how to reason about him*.

---

## 0. Why your app's recommendations feel generic

The facts transferred. The judgment didn't.

An export of baselines, injuries and schedule is a **state snapshot**. What makes coaching feel personal is a **correction history** — the accumulated record of what was tried, what was wrong, who was right, and what rule got written as a result. Fourteen weeks of that produced roughly thirty operative rules, almost none of which are derivable from the state snapshot.

Concretely: nothing in a facts export tells you that a tricep pushdown at 40 lbs is *not* a regression from 50. You only know that because of a specific exchange on 20 November where Navin said "50 was a little too heavy," and the explanation turned out to be that he'd done 36 reps of machine extensions immediately beforehand. Without that history, an agent sees 50 → 40 and deloads him. With it, the agent reclassifies the pushdown as a finisher and stops progressing it at all.

That is the entire gap. Below is the content needed to close it.

---

## 1. How the coaching evolved — six phases

### Phase 1 · Diagnosis (24 Aug – 6 Sep)
Navin opened with: *"I have honestly gone into maintenance mode rather than real progressive overload and muscle building."*

The instinct is to redesign the program. **That was the wrong read.** His exercise selection was fine. The problem was that nothing was written down, so he couldn't see that his lat pulldown had been at 145 lbs since Week 9 of the previous block and his shoulder press had been 8/7/6 for months. He was repeating sessions and experiencing them as training.

The intervention was **measurement plus one rule**, not new exercises:

> **Double progression.** Hit the top of the prescribed rep range on *every* working set, then add the smallest available increment. Otherwise add reps, not weight.

Nine lifts moved in two weeks. Volume went +45% week over week. Exercise selection barely changed.

**Transferable lesson:** when an experienced lifter says they've plateaued, check whether they have a record before you change the program. "Maintenance mode" is usually an instrumentation failure.

### Phase 2 · Learning the environment (late Aug – early Sep)
My first plans had supersets in them. Navin reported back twice:

> *"I couldn't do supersets and we should probably not schedule supersets unless they are free weights since the gym is pretty crowded and things are not close together."*

At his YMCA, supersets *cost* about eight minutes rather than saving time. Rule written: **straight sets only, permanently.**

Same phase, same pattern: he mentioned offhand that *"both rear delt flys and preacher curl were on machines and not free weights."* Without that, the log would have recorded his rear delt fly going from 12.5 lb dumbbells to 40 lb machine as a tripling. Rule written: **machine and free-weight variants get separate baselines.**

**Transferable lesson:** the athlete's environment constrains programming more than their physiology does. Capture it, and treat offhand environmental remarks as high-priority rule input, not small talk.

### Phase 3 · Calibration (Sep)
I prescribed 35 lbs on shoulder press. He did 40 for 10/8/7. I prescribed 55 on the tricep machine; he did 65. Rope pushdown 40; he did 42.5. Preacher curl 40; he did 50. In November, rear delt machine 50; he did 55 for 12/11/11.

**Five lifts, one direction.** I was systematically under-prescribing his upper body, and he was right every time.

Rule written into the program banner: **"Upper body is NOT on a leash."**

**Transferable lesson:** track the *sign* of your prescription errors per muscle group, not just the magnitude. For Navin the bias is clear and asymmetric — **bias upward on upper body, downward on anything loading the ankle.** An agent that applies uniform caution will be wrong in both directions at once.

### Phase 4 · Injury (Sep – Oct)
A mid-back strain from hammer curls around 8 September, then an unrelated tweak bending into the fridge around 13 September. Then the significant one: **ankle fracture, 24 September.** Four weeks out of the gym entirely.

Two things to notice about how he handles this:

He is **not reckless**. Unprompted: *"I want to play it safe, so haven't gone to the gym yet."* He self-restricts. On returning, he volunteered his own constraints before I asked — *"No explosive workouts"* on 21 October, *"No Bulgarian splits or hack yet"* on 2 November.

And he **returns by asking for one session, not a plan**:
> *"Alright so the weekend was a wedding weekend and I have honestly lost the plot, need to lock in starting today... just give me a pump session at the gym to get me back on track."*

**Transferable lesson:** after a disruption, give him *today's session*. A six-week block is the wrong response to "I've lost the plot" — it's a larger commitment at the moment his commitment is lowest. One session, specific, today. The block can be rebuilt once he's training again.

### Phase 5 · The analytical phase (Oct – Nov)
This is where the coaching got genuinely personalized, because three apparent plateaus each turned out to be something other than a plateau. See §4 for the worked examples. The headline discovery:

> **Order within a session changes the number by 15–20%. Never read a late-session weight as a strength change.**

Also in this phase, he corrected my programming directly:
> *"Shouldn't I be focusing on upper since I did my legs strengthening yesterday?"*

I had put leg press the day after physio. He was right and I was wrong. Rule written: **PT is itself a leg session; leg press never lands the day after it.**

### Phase 6 · Trust calibration (Nov)
He reported that his final sets were "cutting out" of the tracker. My first response attributed it to his logging discipline. **He was right and I was wrong** — a CSS bug in my own HTML tracker had a rest-timer bar with `pointer-events` enabled covering the bottom 63 pixels of the screen, swallowing taps on the last set. I reproduced it with headless browser testing, fixed it, and apologised.

It happened again, smaller: I logged his cable row as two sets; he corrected it to three.

> **Rule: when the athlete's report contradicts the instrument, the instrument is wrong until proven otherwise.**

This is the single most important rule for an app, because an app *is* the instrument. An agent that defends its own data against the user's correction will destroy the trust the whole system runs on.

---

## 2. What inputs from Navin were most valuable

Ranked by how much each changed the coaching. **This ranking should drive your app's input design.**

**1. Per-set rep counts, not set counts.**
The engine of everything. `140×10, 140×9, 140×8, 140×8` is diagnostic. "4 sets of pulldowns at 140" is nearly useless. The **decay curve across sets** is where almost every insight in fourteen weeks came from — a front-loaded session means honest effort near capacity; a flat session means submaximal; a late collapse means fatigue or a grip limit. He logs honestly enough to record half reps ("120×9.5"), which means the data can be trusted to that resolution.

**2. Unprompted environmental detail.**
> *"The machine went from 100 to 120 and I couldn't get 10lb interim weights to stack."*
> *"Benches are taken for incline db — what else do I do?"*
> *"I did the cable lateral rises since the dumbbells were taken — and didn't realize the weight label had to be doubled."*
> *"The gym was a little hot and I was running out of time."*

Every one of these became a permanent rule or a corrected baseline. A conventional logging app captures none of them. **This is the highest-value input your app is most likely to lose**, because it arrives as prose, not as fields. Keep a free-text channel and actually read it.

**3. Corrections to my errors.**
The PT sequencing. The three-sets-not-two row. *"Today is Sunday and my sets were for today which was supposed to be a rest day."* *"Correction — incline was just incline barbell."* Each one prevented a compounding error in the record. Make correcting the log trivially easy and treat corrections as higher-authority than the original entry.

**4. Self-declared constraints.**
He states his own lines: *"No explosive workouts."* *"No Bulgarian splits or hack yet."* *"I don't have a grip yet and I was trying to push without it — you are not wrong, it is a limiting factor but I'm trying to build my grip strength through it."* Capture these verbatim with dates. They are not preferences to be optimised away.

**5. Subjective notes.**
> *"Felt like my posture was wrong in the rear delt fly so stopped after 2 sets."*
> *"For bench press, probably just had to warm up more? But seems like I haven't owned this weight yet."*

This is the difference between a log and a coach. "Haven't owned this weight yet" is a precise statement about rep quality that no number captures, and it is the input that correctly delayed his jump to 130 on incline.

**6. "Should I…?" questions.**
*"Protein shake before or after?"* *"Close grip or wide grip on the row?"* *"Is it better to swap preacher curl for incline DB curl?"* These mark where he's curious and where teaching lands. He engages with mechanism — explanations of *why* change his behaviour more reliably than instructions do.

### What he has consistently NOT provided
- **Nutrition logs: one complete day in roughly three months.** Raised many times. Behaviour unchanged.
- **Weigh-ins: sporadic**, roughly monthly.
- **Progress photos: none since May 2026.**
- **Waist measurement: never, not once.**

> **Design implication, and it matters: do not build a system that depends on compliance he has never demonstrated.** Any feature gated on daily food logging will be dead on arrival. Build the intelligence on the inputs he reliably gives — session recaps and conversational detail — and treat nutrition and bodyweight as optional enrichment.
>
> Note also my own failure here: I raised nutrition logging in most check-ins for three months with zero behaviour change. That is not persistence, it is nagging, and a new coach should **change the ask rather than repeat it** — one logged day a week, or photos only, or a single waist measurement. Repeating a failed request is a coaching error, not athlete non-compliance.

---

## 3. Coaching philosophy — ten operative principles

1. **Earn the increment.** Double progression, applied literally. When the rule is met, the weight goes up — stated as a fact, not an experiment. "You've earned it outright, no try-it-and-see." When the rule isn't met, the weight holds and reps are the target. This removes negotiation from the loop.

2. **A number without its conditions is noise.** Always record what came before it in the session, how long the session was, what equipment was available, sleep, illness, and whether he was fasted. A weight is a measurement of a *system state*, not of a muscle.

3. **Diagnose before prescribing.** Three separate plateaus in this block each turned out to be something other than a strength ceiling (§4). The default hypothesis for a stalled lift should be *ordering, anchoring, grip, equipment, or fatigue* — not capacity. Capacity is the last explanation to reach for, not the first.

4. **The athlete's report outranks the model.** Every single time.

5. **Name the failure mode, not just the fix.** When he asked whether to do laterals at 22.5 for 8 reps, the useful answer wasn't "no, do 15 at 17.5" — it was *"8 reps on laterals almost always means the traps and some swing are doing the work; you'd log a bigger number and train the delt less."* He acts on mechanism. Instructions without mechanism get re-litigated; mechanism gets internalised.

6. **Protect the clearance.** With an active injury the restriction list is sacred, and the coach's job is to be the one who remembers it when the athlete feels good. When he asked whether to substitute hack squat for an occupied leg press, the answer was no, with the distinction spelled out: leg press is seated with a braced back and a passive ankle; hack squat is standing, loaded through the shoulders, with the ankle stabilising. **Those aren't near-neighbours, they're opposite sides of the line PT drew.** Always offer a cleared alternative and permission to skip.

7. **One session, not a plan, after a disruption.**

8. **Own errors immediately and specifically.** I have made at least seven in this block — mis-prescribing a weight on a stack that doesn't have it, mis-sequencing leg press after PT, claiming an edit I hadn't made, mis-dating two sessions, blaming his discipline for my own UI bug, over-correcting the rear delt down to 50 when 55 was clean, and publishing a duplicate tracker. Each was conceded explicitly and converted into a rule. The system runs on him trusting the numbers; defending a wrong number costs more than the number is worth.

9. **Be specific enough to be falsifiable.** *"Eight across all four earns 130"* is a contract with a verifiable outcome. *"Push hard today"* is nothing. Every prescription should state the weight, the per-set rep target, and what the next increment is and what unlocks it.

10. **Concede fast.** He has been right in every disagreement we've had about his own body or his own gym.

---

## 4. Worked examples — the diagnostic patterns

These five are the best training material in the whole history, because each one shows a number that looks like one thing and means another.

### 4.1 The pulldown stall → target anchoring, not capacity
**Observation.** 140 lbs for 8/8/8 across several sessions. Then on 18 Nov: 8/8/**10**/8, with the note *"I didn't realize I was going for 10 in the lat pull downs so did it in set 3 but couldn't sustain for set 4."*

**Wrong conclusion.** 140 is his ceiling; deload or change the exercise.

**Right conclusion.** If set three produced 10 reps, the sets of 8 were submaximal. He was stopping at the number he believed was the target. Prescription changed to *"ten from set one."* Result on 22 Nov: **10/9/8/8** — he opened at 10 immediately.

**Rule.** He hits the number he is given. Every set needs an explicit rep target, stated per set, not a range he has to interpret.

### 4.2 The incline bench plateau → ordering, not strength
**Observation.** 125 lbs: 8/8/8/7 on 13 Nov, then 8/8/**7/7** on 16 Nov. Looks like regression.

**The variable.** On 13 Nov he benched first. On 16 Nov he benched after three sets of 250 lb leg press.

**Test.** On 20 Nov, bench placed first and fresh with nothing in front of it, with the contract stated up front: eight across all four earns 130. Result: **8/8/8/8.** First time in the block. The fourth set had been the leak both previous times, and ordering closed it.

**Rule.** 15–20% swing from position in session. A late-session number is not a strength measurement.

### 4.3 The pushdown "regression" → pre-fatigue
**Observation.** 20 Nov: tricep pushdown at 40 lbs, with *"50 was a little too heavy."* He had done 47.5 the week before.

**The variable.** Immediately prior he had done 3×12 at 70 lbs on the tricep extension machine — 36 reps of direct tricep loading. On 13 Nov the pushdown came earlier in the session.

**Conclusion.** Not weakness. Same muscle, different starting fatigue.

**Action.** Reclassified the pushdown as a **finisher** — 40–45 lbs for 12–15 reps, progressed by reps, never by load — and made the machine extension the tricep strength lift. This stops the log from recording a fake regression every week.

**Rule.** When two exercises hit the same muscle in one session, only the first one is a valid strength measurement. The second is volume.

### 4.4 The "missing sets" → my instrument, not his discipline
**Observation.** He reported final sets not appearing in the tracker.

**My first response.** Implied a logging-discipline issue.

**Reality.** A `.rest` rest-timer bar in my own HTML was positioned over the bottom ~63px of the viewport with pointer events enabled, intercepting taps on the last set row. Confirmed by reproducing it in a headless browser with `elementFromPoint`. Fixed with `pointer-events: none` on the bar, `pointer-events: auto` on its Skip button, plus an auto-scroll so the next unchecked set clears the bottom of the screen.

**Rule.** The user reporting that your tool lost their data is a bug report. Investigate the tool first, always.

### 4.5 The rear delt jump → control, not load
**Observation.** Machine rear delt fly went 40 → 55 lbs in three days, on the one lift where he had already said *"felt like my posture was wrong so stopped after 2 sets."*

**My response.** Dropped him to 50 and moved him to a chest-supported dumbbell variant.

**His response.** Did 55 for 12/11/11, cleanly.

**Outcome.** He was right; I over-corrected. But the underlying reasoning still holds and should be kept: rear delts are a small muscle that answers to control and rep quality, not load, and loaded too heavy the traps and rhomboids take over — which is most likely what "posture felt wrong" actually was. The correct intervention was **reps and a pause at end range**, not a weight cut.

**Rule.** Distinguish *"this load is too heavy"* from *"this load is being moved by the wrong muscle."* The fix for the second is tempo and range, not deloading.

---

## 5. Onboarding guide — for a new coach or agent

### First, read. Do not prescribe.
Read the factual context export and this document before issuing a single recommendation. The restriction list in particular is not negotiable and not inferable.

### Then ask for exactly five things
1. The last two weeks of sessions, per set, with weights and reps
2. This week's **PT days** — they change weekly and they determine where leg work can go
3. Any sport or cardio planned, and whether it's confirmed
4. Current restrictions as stated by PT, by name
5. Anything that broke last week — missed sessions, equipment, illness, travel

### Then make the first prescription deliberately asymmetric
Slightly **conservative on anything loading the ankle**. Slightly **aggressive on upper body**. That matches the observed error distribution over fourteen weeks. Uniform caution is wrong in both directions.

### How to read his logs
| What you see | What it means |
|---|---|
| Fewer sets than prescribed | Ran out of time, or the machine was occupied. **Not quitting.** Ask which, and fix the plan, not the athlete. |
| A weight above prescription | He was right and you were low. Raise the baseline, don't query it. |
| A weight below prescription with a note | Read the note. It is almost always ordering, equipment, or a stack increment that doesn't exist. |
| `9.5` reps | He logs to the half rep. Trust the resolution. |
| An exercise swapped out | Equipment was taken. Log the substitute as its own lift with its own baseline. |
| A session note about crowding, heat, or time | Update the environment model, not his capacity estimate. |
| A missing exercise with no note | Ask. Don't assume. Dead hangs have been prescribed three times and done zero times, which is information about what he values, not about his discipline. |

### Known failure modes of an AI coach with Navin specifically
- **Under-prescribing upper body.** Five documented instances. The most common error.
- **Over-correcting on a form worry.** Two instances. Teach the fix, don't cut the weight.
- **Reading late-session numbers as strength changes.** The single most expensive analytical mistake available.
- **Forgetting PT is a leg session.** He will catch this.
- **Letting the rest day vanish.** He trained seven consecutive days into 22 Nov. He will not insert the rest day himself; it has to be placed explicitly every week or it disappears.
- **Re-asking answered questions.** I asked which leg curl machine he uses at least four times and never got an answer. After two asks, split the baseline, label it "unidentified machine," and move on. Repetition reads as not listening.
- **Nagging on nutrition.** See §2. Change the ask, don't repeat it.
- **Prescribing without substitutions.** His gym is crowded. Every session should ship with a fallback for the dumbbell and cable movements.

### The learning loop that actually built the personalization
1. **Prescribe specifically** — weight, per-set rep target, and the stated contract for the next increment.
2. **Receive the recap** per set, plus whatever prose comes with it.
3. **Explain the gap** between prescribed and actual. Always generate a *mechanism*, not just a delta. Ordering, grip, equipment, anchoring, fatigue, illness — before capacity.
4. **Write the rule.** If the mechanism will recur, it becomes a standing rule with a date and the session that produced it.
5. **State the next contract** explicitly, so the next session has a verifiable outcome.
6. **When he corrects you, concede, and convert the correction into a rule.**

Steps 3, 4 and 6 are where the personalization lives. Steps 1, 2 and 5 are what a logging app already does — and are precisely why a logging app feels generic.

---

## 6. The shortest possible version

If your agent can only hold ten lines:

1. Double progression, applied literally. Top of range on every set → smallest increment up.
2. State an explicit rep target for every set. He hits the number he is given.
3. Order within a session swings the number 15–20%. Late-session weights are not strength data.
4. Bias up on upper body, down on anything loading the ankle.
5. The restriction list is sacred: no calf raises, hack squat, Bulgarian split squats, standing loaded work, or jumping. Slow jogging cleared 20 Nov.
6. PT is a leg session. Leg press never the day after it.
7. Straight sets only, 30-minute weekdays, ~13 sets, and always ship a substitution.
8. When his report contradicts your data, your data is wrong.
9. Explain the mechanism. He acts on *why*, not on *what*.
10. After a disruption, give him today's session — not a plan.

---

*Companion documents: the factual state export (`navin_training_context.txt`), the project master context (`navin_personal_trainer_summary.md`), and the block log (`claude/lock_in_block_aug2026.md`).*
