-- History provenance, and reps at the resolution the data actually has.
--
-- Driven by importing the 1 Sep - 3 Dec chat export, which carries a `confidence` column
-- the schema had nowhere to put. Two changes, both about not quietly losing fidelity.

-- 1. Where a session's numbers came from, and how far they can be trusted.
--
-- The import window contains sessions that genuinely happened but whose per-set numbers
-- are unrecoverable. Those belong in frequency and consistency stats and must never reach
-- a progression model. Today they are indistinguishable from a session logged in the app
-- that recorded nothing — which is an abandoned session, a different fact entirely.
create type session_data_quality as enum (
  -- Firsthand per-set numbers: logged in the app, imported from the workbook, or quoted
  -- verbatim from the user's own message.
  'complete',
  -- Accurate but secondhand — numbers restated while analysing them rather than reported
  -- set by set. Usable for progression; worth knowing it is one remove from the source.
  'reported',
  -- The session happened and the exercise list is known; the numbers are gone. Counts
  -- towards attendance, never towards progression.
  'attendance_only'
);

alter table sessions
  add column if not exists data_quality session_data_quality not null default 'complete',
  -- Free text rather than an enum: the set of importers grows, and an unknown source
  -- should be recordable without a migration. Null means logged in the app.
  add column if not exists source text;

comment on column sessions.data_quality is
  'How far the per-set numbers can be trusted. attendance_only sessions must be excluded '
  'from progression but counted in frequency and adherence.';
comment on column sessions.source is
  'Which importer or surface produced this row. Null means logged in the app directly.';

-- 2. Reps can be fractional, and rounding changes a progression decision.
--
-- The source data contains 120 lb x 9.5 and states the resolution is deliberate. A
-- smallint forces a choice between rounding up — which fabricates clearing the top of a
-- rep range and so earns a weight increase that was not earned — and rounding down, which
-- happens to be safe here but only by luck rather than by design. Storing what was
-- actually done removes the choice.
--
-- The generated columns depend on the type, so they are dropped and recreated. Both are
-- `stored`, so this rewrites the table; at this size that is immaterial.
alter table set_logs drop column if exists volume;
alter table set_logs drop column if exists est_1rm;

alter table set_logs alter column reps type numeric(4,1);

alter table set_logs
  add column volume numeric(10,2) generated always as (weight_lbs * coalesce(reps, 0)) stored;
-- Epley, matching the original spreadsheet exactly (115 lb x 8 -> 145.7).
alter table set_logs
  add column est_1rm numeric(10,2) generated always as (
    weight_lbs * (1 + coalesce(reps, 0) / 30.0)
  ) stored;

comment on column set_logs.reps is
  'Nullable: the source contains "set done, rep count not reported", and '
  'lib/progression.ts treats unreported reps as not clearing the range. Fractional '
  'because half reps are logged deliberately and rounding up would earn a false increase.';
