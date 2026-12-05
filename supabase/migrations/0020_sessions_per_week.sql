-- How many sessions a week the user intends to train.
--
-- The split guideline is indexed on sessions per week, and the app had no such field. It
-- stored `day_preferences.can_train` per day — availability — and his are all seven set to
-- true, so a recommendation keyed on availability would have said "push/pull/legs twice a
-- week" to someone who trains three or four times.
--
-- Availability is an upper bound. Intent is a different number and neither can be derived
-- from the other: a person with seven free evenings who wants four sessions is the normal
-- case, not an edge one.
--
-- Nullable rather than defaulted, deliberately. A default of 4 would be indistinguishable
-- from an answer, and the whole point of asking is to key the split recommendation to
-- something the user actually said. Null means "not asked yet", and the recommendation
-- falls back to counting available days with that caveat stated.
alter table profiles
  add column if not exists sessions_per_week smallint
    check (sessions_per_week is null or sessions_per_week between 1 and 7);

comment on column profiles.sessions_per_week is
  'Sessions the user intends to train per week, which drives the split recommendation. '
  'Distinct from day_preferences.can_train, which is availability and only an upper bound. '
  'Null means not yet asked.';
