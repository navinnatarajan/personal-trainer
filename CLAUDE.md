@AGENTS.md

# Saturday Fitness

Start with `docs/DEVELOPERS.md` (how it works) and `docs/PRODUCT.md` (why it works that
way). `docs/DECISIONS.md` holds the reasoning behind every non-obvious call, including two
recorded corrections — read it before re-litigating anything.

## Standing rules

**Keep the docs current in the same commit as the change.** Documentation written later is
a reconstruction.

| Changed | Update |
|---|---|
| Schema, scripts, structure, conventions | `docs/DEVELOPERS.md` |
| Features, flows, product reasoning, omissions | `docs/PRODUCT.md` |
| A non-obvious decision, or one reversed | `docs/DECISIONS.md` |
| Build sequence or phase scope | `docs/PLAN.md` |
| System boundaries or a vendor choice | `docs/ARCHITECTURE.md` |

**Verify before reporting.** Run **`npm run gate`** — typecheck, lint, unit and integration
in one command — plus `./scripts/verify-schema.sh` for schema changes, verified locally
first and then confirmed against the live database, saying which was checked.

Two rules behind that, both paid for:

- **`npm test` alone is not the gate.** It excludes the integration suite by design, so a
  green unit run can sit on top of a red project. One did, for two days.
- **Never pipe a verification step through `tail` or `head`.** A stale assertion survived a
  day because `npx vitest run | tail -3` printed the timing line and hid the failure above
  it, and the commit said the suite passed. A check whose output you truncate is not a
  check.

**This is Next.js 16.** Middleware is called Proxy (`proxy.ts`); `middleware.ts` is never
invoked. `cookies()` is async; `params`/`searchParams` are Promises. Read
`node_modules/next/dist/docs/` rather than relying on recalled patterns.

**Rules in code, judgement in the model.** Anything deterministic — progression, session
timing, adherence maths — is computed and unit-tested, never left to the model.

**Never delete data to tidy up.** Excluded exercises keep their history; the importer
refuses to prune anything with logged sets.
