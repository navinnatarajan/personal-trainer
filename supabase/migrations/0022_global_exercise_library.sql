-- A global exercise library, and a path for a new user to get one.
--
-- Why this exists: there was no code path that gave a new user any exercises at all. The
-- 37 rows in production were created once, for one person, by scripts/classify-exercises
-- and the spreadsheet import. A second user onboarded into an empty library, which meant
-- the coach prompt's "## Exercises you may use" block rendered empty while still
-- instructing the model to use those names exactly, and validatePlan then rejected
-- whatever it invented. Nothing about that was specific to who the user was.
--
-- Shape: a global template table, and per-user rows copied from it. The library is global
-- as a *source of truth*; the per-user copy has to stay, for two reasons that are not
-- going away. set_logs.exercise_id points at a user's row, so a shared row could not carry
-- one person's history. And `preference` (favourite / excluded / anchor) is per-user by
-- definition — one person's excluded lift is another's anchor.
--
-- Equipment is set on every row here, which it mostly was not before: 35 of the 37
-- existing rows have equipment null, and null passes the filter in assemble.ts by design
-- ("absence of data is not evidence the gym lacks it"). That made the gate close to inert.
-- With equipment populated, a user who has dumbbells and nothing else gets a library that
-- is actually loadable, and every group still has a compound in it.
--
-- Equipment strings match the onboarding vocabulary (app/onboarding/schema.ts EQUIPMENT),
-- lowercased, because the filter compares lowercased on both sides. Where a movement needs
-- two things, the scarcer one is named: a flat barbell bench is gated on the rack, not the
-- bench.

create table exercise_library (
  id            uuid primary key default gen_random_uuid(),
  name          text not null unique,
  muscle_group  text not null,
  equipment     text,
  unit          weight_unit not null default 'lb',
  increment_lbs numeric(4,1) not null default 5,
  movement_type movement_type not null default 'accessory',
  -- Ordering within a group when presenting choices. Lower sorts first.
  sort_order    integer not null default 100,
  notes         text,
  created_at    timestamptz not null default now()
);

comment on table exercise_library is
  'Global starter library. Copied into exercises per user at onboarding; never referenced by set_logs.';

alter table exercise_library enable row level security;

-- Readable by any signed-in user, writable by no one. Changes ship as migrations, so the
-- library cannot be edited into an inconsistent state from the app.
create policy exercise_library_read on exercise_library
  for select using (auth.uid() is not null);

insert into exercise_library (name, muscle_group, equipment, unit, increment_lbs, movement_type, sort_order) values
  -- Chest
  ('Flat Bench (BB)',            'Chest',     'barbell & rack', 'lb', 5,   'compound',  10),
  ('Incline Bench (BB)',         'Chest',     'barbell & rack', 'lb', 5,   'compound',  20),
  ('Flat DB Press',              'Chest',     'dumbbells',      'lb', 5,   'compound',  30),
  ('Incline DB Press',           'Chest',     'dumbbells',      'lb', 5,   'compound',  40),
  ('Chest Press (Machine)',      'Chest',     'machines',       'lb', 5,   'compound',  50),
  ('Incline Press (Machine)',    'Chest',     'machines',       'lb', 5,   'compound',  60),
  ('Cable Fly / Pec Deck',       'Chest',     'cables',         'lb', 5,   'accessory', 70),
  ('Push-Up',                    'Chest',     null,             'BW', 0,   'compound',  80),

  -- Back
  ('Pull-Up',                    'Back',      'pull-up bar',    'BW', 0,   'compound',  10),
  ('Lat Pulldown (Wide Grip)',   'Back',      'machines',       'lb', 5,   'compound',  20),
  ('Lat Pulldown (Neutral)',     'Back',      'machines',       'lb', 5,   'compound',  30),
  ('Barbell Row',                'Back',      'barbell & rack', 'lb', 5,   'compound',  40),
  ('One-Arm DB Row',             'Back',      'dumbbells',      'lb', 5,   'compound',  50),
  ('Cable Row',                  'Back',      'cables',         'lb', 5,   'compound',  60),
  ('Chest-Supported Row',        'Back',      'machines',       'lb', 5,   'compound',  70),
  ('Straight Arm Pulldown',      'Back',      'cables',         'lb', 5,   'accessory', 80),

  -- Legs
  ('Back Squat (BB)',            'Legs',      'barbell & rack', 'lb', 5,   'compound',  10),
  ('Hack Squat',                 'Legs',      'hack squat',     'lb', 10,  'compound',  20),
  ('Leg Press',                  'Legs',      'leg press',      'lb', 10,  'compound',  30),
  ('Goblet Squat (DB)',          'Legs',      'dumbbells',      'lb', 5,   'compound',  40),
  ('Bulgarian Split Squat (DB)', 'Legs',      'dumbbells',      'lb', 5,   'compound',  50),
  ('Romanian Deadlift (BB)',     'Legs',      'barbell & rack', 'lb', 5,   'compound',  60),
  ('Romanian Deadlift (DB)',     'Legs',      'dumbbells',      'lb', 5,   'compound',  70),
  ('Walking Lunge (DB)',         'Legs',      'dumbbells',      'lb', 5,   'accessory', 80),
  ('Leg Extension',              'Legs',      'machines',       'lb', 5,   'accessory', 90),
  ('Leg Curl (Seated)',          'Legs',      'machines',       'lb', 5,   'accessory', 100),
  ('Calf Raise (Seated)',        'Legs',      'machines',       'lb', 5,   'accessory', 110),

  -- Glutes. Its own group deliberately: filed under Legs, glute work is invisible to
  -- anyone tracking it, which is the whole reason for grouping by muscle in the first
  -- place. The library had no glute-specific movement at all before this.
  ('Hip Thrust (BB)',            'Glutes',    'barbell & rack', 'lb', 5,   'compound',  10),
  ('Hip Thrust (Machine)',       'Glutes',    'machines',       'lb', 5,   'compound',  20),
  ('Sumo Deadlift (BB)',         'Glutes',    'barbell & rack', 'lb', 5,   'compound',  30),
  ('Step-Up (DB)',               'Glutes',    'dumbbells',      'lb', 5,   'compound',  40),
  ('Hip Abduction (Machine)',    'Glutes',    'machines',       'lb', 5,   'accessory', 50),
  ('Cable Kickback',             'Glutes',    'cables',         'lb', 5,   'accessory', 60),
  ('Glute Bridge',               'Glutes',    null,             'BW', 0,   'accessory', 70),

  -- Shoulders
  ('Overhead Press (BB)',        'Shoulders', 'barbell & rack', 'lb', 5,   'compound',  10),
  ('DB Shoulder Press',          'Shoulders', 'dumbbells',      'lb', 5,   'compound',  20),
  ('Shoulder Press (Machine)',   'Shoulders', 'machines',       'lb', 5,   'compound',  30),
  ('Lateral Raise (DB)',         'Shoulders', 'dumbbells',      'lb', 2.5, 'accessory', 40),
  ('Cable Lateral Raise',        'Shoulders', 'cables',         'lb', 2.5, 'accessory', 50),
  ('Rear Delt Fly (DB)',         'Shoulders', 'dumbbells',      'lb', 2.5, 'accessory', 60),
  ('Rear Delt Fly (Machine)',    'Shoulders', 'machines',       'lb', 5,   'accessory', 70),
  ('Face Pull',                  'Shoulders', 'cables',         'lb', 5,   'accessory', 80),

  -- Biceps
  ('EZ Bar Curl',                'Biceps',    'barbell & rack', 'lb', 5,   'accessory', 10),
  ('DB Curl',                    'Biceps',    'dumbbells',      'lb', 2.5, 'accessory', 20),
  ('Hammer Curl',                'Biceps',    'dumbbells',      'lb', 2.5, 'accessory', 30),
  ('Incline DB Curl',            'Biceps',    'dumbbells',      'lb', 2.5, 'accessory', 40),
  ('Cable Curl',                 'Biceps',    'cables',         'lb', 5,   'accessory', 50),
  ('Preacher Curl (Machine)',    'Biceps',    'machines',       'lb', 5,   'accessory', 60),

  -- Triceps
  ('Close Grip Bench (BB)',      'Triceps',   'barbell & rack', 'lb', 5,   'compound',  10),
  ('Dip',                        'Triceps',   null,             'BW', 0,   'compound',  20),
  ('Skull Crusher (EZ Bar)',     'Triceps',   'barbell & rack', 'lb', 5,   'accessory', 30),
  ('Tricep Pushdown (Rope)',     'Triceps',   'cables',         'lb', 5,   'accessory', 40),
  ('Tricep Pushdown (Bar)',      'Triceps',   'cables',         'lb', 5,   'accessory', 50),
  ('Overhead Cable Extension',   'Triceps',   'cables',         'lb', 5,   'accessory', 60),
  ('Tricep Extension (Machine)', 'Triceps',   'machines',       'lb', 5,   'accessory', 70),

  -- Core
  ('Plank',                      'Core',      null,             'BW', 0,   'core',      10),
  ('Dead Bug',                   'Core',      null,             'BW', 0,   'core',      20),
  ('Ab Wheel Rollout',           'Core',      null,             'BW', 0,   'core',      30),
  ('Hanging Leg Raise',          'Core',      'pull-up bar',    'BW', 0,   'core',      40),
  ('Cable Crunch',               'Core',      'cables',         'lb', 5,   'core',      50),
  ('Pallof Press',               'Core',      'cables',         'lb', 5,   'core',      60);

-- ---------------------------------------------------------------------------
-- Giving a user their copy
-- ---------------------------------------------------------------------------
--
-- Only when they have none. Not an upsert over an existing library: the one user who has
-- a library built it from real history, and silently adding 30 movements to it mid-week
-- would change what the coach may program without them asking for that. Growing an
-- existing library is a separate, deliberate action.
--
-- security definer so the insert is not subject to the caller's RLS on a table they are
-- allowed to write anyway; the user_id is taken from auth.uid() and cannot be passed in,
-- so this cannot seed somebody else's account.

create function seed_exercise_library() returns integer
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  n   integer;
begin
  if uid is null then
    raise exception 'not signed in';
  end if;

  if exists (select 1 from exercises where user_id = uid) then
    return 0;
  end if;

  insert into exercises (user_id, name, muscle_group, equipment, unit, increment_lbs, movement_type)
  select uid, l.name, l.muscle_group, l.equipment, l.unit, l.increment_lbs, l.movement_type
  from exercise_library l;

  select count(*) into n from exercises where user_id = uid;
  return n;
end;
$$;

comment on function seed_exercise_library is
  'Copies the global library into the caller''s exercises, but only if they have none. Returns the row count, 0 if it declined.';

-- Supabase provides the `authenticated` role; the local verification harness does not.
revoke all on function seed_exercise_library() from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function seed_exercise_library() to authenticated;
  end if;
end $$;
