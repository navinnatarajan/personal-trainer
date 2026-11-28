# Method

Source material for how the coach reasons, as opposed to what it knows.

`coaching-method-navin.md` is an export from fourteen weeks of actual coaching, written to
be read by whoever builds the next version of this. It is kept verbatim rather than
summarised, because the worked examples are the part that teaches — a number that looks
like a regression and is actually pre-fatigue is not a rule you can state convincingly
without the case behind it.

**It is not loaded at runtime.** Twenty-two kilobytes of narrative in every generation
would be expensive and would bury the operative rules among the stories. The rules it
yields live in `lib/coach/prompts.ts`; this document is why they are there.

Its central claim is worth repeating, because it is the clearest statement of what this
app has to get right:

> The facts transferred. The judgment didn't. An export of baselines, injuries and
> schedule is a **state snapshot**. What makes coaching feel personal is a **correction
> history** — the accumulated record of what was tried, what was wrong, who was right, and
> what rule got written as a result.

A state snapshot is what `lib/coach/assemble.ts` builds today. The correction history does
not exist yet, and building it is the open structural work.
