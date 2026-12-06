-- Weekly availability, captured at the check-in and scoped to one week.
--
-- Until now the only per-week input was free text, and "## Days available this week" in
-- the coach prompt was rendered from `day_preferences` — a standing preference. So a week
-- that differs from the norm (travel, a short week, a borrowed gym) could only be
-- expressed in prose and hoped for, while the capacity and split advice was still computed
-- from the standing numbers. Structured where it is structured; prose for the rest.
--
-- `checkins` already existed for exactly this and was never written to. Its comment has
-- said "availability, time budget, niggles as captured by the check-in form" since 0001.
--
-- The hard requirement: editing a week must not change the standing preference. Nothing
-- here writes to `day_preferences`, and the override is keyed by week number, so it
-- expires on its own rather than needing to be undone.

alter table checkins
  add column notes text;

comment on column checkins.notes is
  'the user''s own words at this check-in, verbatim — the unstructured half of the input';

comment on column checkins.user_constraints is
  'this week''s availability, overriding day_preferences for this week only: '
  '{"days":[{"dow":1,"canTrain":true,"durationMin":45}, ...]}. '
  'dow is ISO, 1 Monday through 7 Sunday. An absent or empty days array means '
  'the standing preference applies.';

-- A shape guard rather than full validation: the column is read by the planner, and a
-- wrong *type* there is the failure that would be hardest to trace — days silently
-- ignored, a plan quietly built from standing preferences, and no error anywhere.
alter table checkins
  add constraint checkins_days_is_array check (
    user_constraints -> 'days' is null
    or jsonb_typeof(user_constraints -> 'days') = 'array'
  );
