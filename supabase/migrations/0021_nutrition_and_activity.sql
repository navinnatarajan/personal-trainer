-- Daily nutrition as coarse buckets, and physical activity outside the gym.
--
-- ## Nutrition
--
-- A bucket is stored as a bucket. The midpoint of a range is never persisted as though it
-- were measured: "Solid" must not become 170 g in the database, because a weekly average
-- built from fabricated midpoints would look precise and be fiction. An exact figure can
-- be given alongside, and only that is ever a number.
--
-- This shape exists because the previous ask failed. One complete day of gram-level
-- nutrition logging in roughly three months is a stored coaching rule — "do not build
-- anything that depends on daily nutrition logging, and change a failed ask rather than
-- repeating it" — so the ask changed from counting grams to one tap in a labelled range.
create type nutrition_bucket as enum ('hit', 'solid', 'low', 'missed');
create type calorie_bucket as enum ('under', 'on_target', 'over');

create table if not exists nutrition_daily (
  user_id        uuid not null references auth.users on delete cascade,
  date           date not null,
  protein_bucket nutrition_bucket,
  calorie_bucket calorie_bucket,
  -- Optional exact figures, for the days anyone wants to be precise. Null is the norm.
  protein_g      smallint check (protein_g is null or protein_g between 0 and 500),
  calories       smallint check (calories is null or calories between 0 and 10000),
  notes          text,
  updated_at     timestamptz not null default now(),
  primary key (user_id, date)
);

alter table nutrition_daily enable row level security;
create policy "own nutrition" on nutrition_daily
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

comment on table nutrition_daily is
  'One row per day. Buckets are the primary record; protein_g and calories are optional '
  'exact figures. A bucket is never expanded into a number for storage.';

-- ## Activity
--
-- Not a `sessions` row. That table carries progression semantics — representative,
-- data_quality, planned_session_id, set_logs — which mean nothing for a game of basketball
-- or a PT appointment, and every existing consumer of it assumes a lifting session. Adding
-- a kind column there would need a filter in each of them, and missing one would silently
-- corrupt progression or adherence.
--
-- Not `user_activities` either: that holds the recurring schedule ("Basketball, Tue, hard"),
-- not occurrences. Both facts are needed and they are different.
--
-- The payoff is larger than the feature. `user_activities` is empty, so the stored
-- correction rule "never schedule leg press the day after PT" has never been able to fire —
-- the coach is told the rule and never told which days PT falls on. Logging PT as an
-- activity is the input that rule has always needed.
create type activity_kind as enum ('sport', 'cardio', 'pt', 'walk', 'other');

create table if not exists activity_log (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users on delete cascade,
  date       date not null,
  kind       activity_kind not null,
  name       text not null,
  minutes    smallint check (minutes is null or minutes between 1 and 600),
  intensity  activity_intensity not null default 'moderate',
  notes      text,
  created_at timestamptz not null default now()
);

create index if not exists activity_log_user_date_idx on activity_log (user_id, date);

alter table activity_log enable row level security;
create policy "own activity" on activity_log
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

comment on table activity_log is
  'Physical activity outside the gym, one row per occurrence. Distinct from '
  'user_activities, which is the recurring schedule. PT rows are what the leg-press '
  'correction rule needs in order to fire.';
