-- Generation in stages, because the host caps a function at 60 seconds.
--
-- A single-shot generation is 89-108s measured, so on Vercel Hobby it cannot finish at
-- all — and a killed function writes nothing, which is how a row came to sit at
-- `generating` for twenty-one minutes with a screen counting upwards beside it.
--
-- The work is now a sequence of short calls: the shape of the week (~13s), then one
-- session at a time (~10s each), then the week note. Each is its own request, so each
-- finishes with room to spare. These two columns are what makes it resumable — progress
-- lives in the row, not in a process, so a dropped connection costs one step rather than
-- the whole week.

alter table week_plans
  add column generation_stage text,
  add column generation_shape jsonb;

comment on column week_plans.generation_stage is
  'how far a staged generation has got: shape | sessions | note | done. null for rows that predate staging or were built in one shot';

comment on column week_plans.generation_shape is
  'stage-1 output: the week''s days, their budgets and the muscle groups each trains. The brief every session call is given, and what the principle checks read before any exercise is chosen';

-- Deliberately no constraint on the value. The set will grow as stages are added, and a
-- check constraint here would mean a migration every time one is — for a column only this
-- module writes and only this module reads.
