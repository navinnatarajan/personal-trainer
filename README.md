# Saturday Fitness

An AI personal trainer that generates a week of training from what you actually lifted, logs
sets at the rack, and reviews progress against stated training principles.

It replaced a workflow spread across three surfaces — an AI chat, a hand-written HTML
tracker, and a spreadsheet moved between them by copy-paste — with one application. Built
solo over ten weeks, with [Claude Code](https://claude.com/claude-code) as the implementation
partner; the product decisions, data model and architecture are mine.

Four intended users. In daily use by me; not a product with customers.

---

## What works

| | |
|---|---|
| **Check-in → plan** | A weekly check-in captures availability, session lengths and non-gym activities as structured input, and generates the next week. Progression is computed in code; the model handles exercise selection, sequencing and the coaching notes. |
| **Session logger** | Server-authoritative start/pause/resume/finish, prefilled weights and reps, per-set timestamps, rest timer. Exercises can be swapped, added or reordered mid-session. |
| **Review** | Strength per muscle group against its own baseline, weekly frequency against target, consistency, body composition, protein and calories. |
| **Coaching memory** | Corrections the user gives are stored as rules and enforced on later plans — *"never schedule leg press the day after PT"* is a row in a table, not a line in a prompt. |

~22,500 lines of application code, 26 migrations, 438 tests, 44 recorded decisions.

---

## The parts worth reading

**`lib/progression.ts` — rules in code, judgement in the model.** Double progression, session
timing and adherence arithmetic are computed and unit-tested. The model is handed those
results as fact and asked only for what it is good at. A silent bug in progression destroys
trust in the whole app, so progression is never a model's decision.

**`lib/coach/principles.ts` — principles as executable objects.** Each carries a statement, a
rationale, and up to two checkers: one that runs against a generated plan, one against what
was actually performed. The same sentence guides design and reviews reality, so no principle
can be prose that nothing tests.

**`lib/coach/stages.ts` — generation that fits a 60-second function cap.** A single-shot
generation measured 89–108s against a hosting limit of 60. Rather than pay to raise the
limit, the work became one short model call per request — the week's shape, then one session
at a time, then the note — with progress persisted so a killed step costs one step rather
than the week. Moving the context into a *cached* system block cut a session call from 38.3s
to 10.2s.

**`supabase/migrations/` — schema as versioned SQL**, with row-level security on every table
and invariants enforced in `security definer` RPCs. A local Postgres harness applies every
migration the way the deploy path does, then asserts that each RPC *refuses* what it should.

**`docs/DECISIONS.md` — 44 entries, each with the alternative that was rejected.** Including
the mistakes, and the corrections to earlier entries. This is the most useful file in the
repository.

---

## Documentation

| | |
|---|---|
| [`docs/PRODUCT.md`](docs/PRODUCT.md) | What this is, who for, and why |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | How the pieces fit, and why Supabase |
| [`docs/DECISIONS.md`](docs/DECISIONS.md) | Every non-obvious call, with its reasoning |
| [`docs/FEEDBACK.md`](docs/FEEDBACK.md) | Defects found in real use, and what each one taught |
| [`docs/DEVELOPERS.md`](docs/DEVELOPERS.md) | Setup, layout, schema, conventions |
| [`docs/PROJECT-BRIEF.md`](docs/PROJECT-BRIEF.md) | The project summarised, with measurements |
| [`docs/PICK-UP-HERE.md`](docs/PICK-UP-HERE.md) | Current state and what is next |

---

## Stack

- **Next.js 16** (App Router, Server Actions, Server Components) + TypeScript + Tailwind
- **Supabase** — Postgres 17, Google auth, row-level security on every table
- **Anthropic API** — `claude-opus-5`, structured outputs, prompt caching
- **Vercel** — push to `main` deploys
- **Vitest** — 387 unit tests, plus 51 integration tests that run against the live project

---

## Running it

```bash
npm install
cp .env.example .env.local   # then fill in the values
npm run check:env            # validates them without printing secrets
npm run dev
```

```bash
npm run gate                 # typecheck, lint, unit and integration tests
./scripts/verify-schema.sh   # applies every migration to a throwaway Postgres, then asserts
npx supabase db push         # deploy migrations (verifying locally does not deploy them)
```

`.env.local` is gitignored and must stay that way: it holds the Anthropic key and the
Supabase `service_role` key, which bypasses row-level security.

### Importing training history

The source spreadsheet is **untracked** — it holds personal health data, and git history is
permanent. Keep your copy at the repo root, where `scripts/import-xlsx.mjs` looks for it:

```bash
node scripts/import-xlsx.mjs                               # dry run
node scripts/import-xlsx.mjs --apply --user <uuid>         # import
```

The script refuses to run if an older copy elsewhere on disk is newer than the one it
selected. Importing the wrong file still passes verification, so it will not guess.

---

## Layout

```
app/                     routes (App Router) and Server Actions
app/api/plan/generate/   one stage of plan generation per request
lib/progression.ts       double progression — pure, unit-tested
lib/coach/               context assembly, prompts, principles, staged generation
lib/session/             session lifecycle and duration precedence
lib/lift/                week strip, check-in timing, review derivations
components/              screens
supabase/migrations/     schema and RLS as versioned SQL
supabase/test/           assertions run against a throwaway Postgres
scripts/                 import tooling, the gate, mockup generators
docs/                    decisions, feedback, architecture, product
```
