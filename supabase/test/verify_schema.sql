-- Behavioural checks against a throwaway database. Verifies the things that are easy to
-- get silently wrong: generated-column arithmetic, the one-active-session guarantee, and
-- that row-level security actually denies another user.
--
-- Run via scripts/verify-schema.sh. Any failure raises and aborts.

\set ON_ERROR_STOP on

begin;

-- Two users, so RLS has something to deny.
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'navin@example.com'),
  ('22222222-2222-2222-2222-222222222222', 'someone-else@example.com'),
  -- A user who has never had anything, for the seed-library test at the end. Created here
  -- because the probe role cannot write to the auth schema.
  ('33333333-3333-3333-3333-333333333333', 'new@example.com');

do $$
declare
  navin uuid := '11111111-1111-1111-1111-111111111111';
  ex_id uuid;
  sess_id uuid;
  got_volume numeric;
  got_1rm numeric;
  got_active_ms bigint;
  got_null_active bigint;
  cnt integer;
begin
  -- The signup trigger should have created profiles automatically.
  select count(*) into cnt from profiles where id = navin;
  if cnt <> 1 then
    raise exception 'FAIL: signup trigger did not create a profile (got % rows)', cnt;
  end if;

  insert into exercises (user_id, name, muscle_group, unit, increment_lbs)
  values (navin, 'Incline Bench (BB)', 'Chest', 'lb', 5)
  returning id into ex_id;

  -- A session that ran 30 minutes wall-clock with 5 minutes paused.
  insert into sessions (user_id, date, session_name, status, started_at, ended_at, paused_ms)
  values (
    navin, '2026-08-24', 'Push', 'completed',
    '2026-08-24 07:00:00+00', '2026-08-24 07:30:00+00',
    5 * 60 * 1000
  ) returning id into sess_id;

  select active_ms into got_active_ms from sessions where id = sess_id;
  if got_active_ms <> 25 * 60 * 1000 then
    raise exception 'FAIL: active_ms should exclude paused time. Expected %, got %',
      25 * 60 * 1000, got_active_ms;
  end if;

  -- Sets from the Workout Log sheet: 115 lb x 8/8/8/7.
  insert into set_logs (user_id, session_id, exercise_id, set_number, weight_lbs, reps, rir)
  values
    (navin, sess_id, ex_id, 1, 115, 8, 1),
    (navin, sess_id, ex_id, 2, 115, 8, 1),
    (navin, sess_id, ex_id, 3, 115, 8, 0),
    (navin, sess_id, ex_id, 4, 115, 7, 0);

  select volume, est_1rm into got_volume, got_1rm
  from set_logs where session_id = sess_id and set_number = 1;

  if got_volume <> 920 then
    raise exception 'FAIL: volume for 115x8 should be 920, got %', got_volume;
  end if;
  -- Sheet displays 145.7 at one decimal; stored at two.
  if round(got_1rm, 1) <> 145.7 then
    raise exception 'FAIL: est_1rm for 115x8 should round to 145.7, got %', got_1rm;
  end if;

  -- Unreported reps must not blow up the generated columns.
  insert into set_logs (user_id, session_id, exercise_id, set_number, weight_lbs, reps)
  values (navin, sess_id, ex_id, 5, 45, null);
  select volume into got_volume from set_logs where session_id = sess_id and set_number = 5;
  if got_volume <> 0 then
    raise exception 'FAIL: volume with null reps should be 0, got %', got_volume;
  end if;

  -- An unfinished session must report no duration rather than a bogus one, so it
  -- cannot pollute averages.
  insert into sessions (user_id, date, session_name, status, started_at)
  values (navin, '2026-08-26', 'Pull', 'active', now())
  returning active_ms into got_null_active;
  if got_null_active is not null then
    raise exception 'FAIL: in-flight session should have null active_ms, got %', got_null_active;
  end if;

  -- An abandoned session must also report no duration: its real end time was never
  -- recorded. lib/session/lifecycle.ts mirrors this, and the two must agree so a figure
  -- computed in the app matches the same figure computed in SQL.
  insert into sessions (user_id, date, session_name, status, started_at)
  values (navin, '2026-08-25', 'Legs', 'abandoned', now() - interval '9 hours')
  returning active_ms into got_null_active;
  if got_null_active is not null then
    raise exception 'FAIL: abandoned session should have null active_ms, got %',
      got_null_active;
  end if;

  -- Only one in-flight session per user.
  begin
    insert into sessions (user_id, date, session_name, status, started_at)
    values (navin, '2026-08-26', 'Legs', 'active', now());
    raise exception 'FAIL: a second active session was allowed';
  exception when unique_violation then
    null; -- expected
  end;

  -- Completed sessions are not restricted, so a normal training week works.
  insert into sessions (user_id, date, session_name, status, started_at, ended_at)
  values (navin, '2026-08-27', 'Push', 'completed', now() - interval '1 hour', now());

  -- ended_at before started_at must be rejected.
  begin
    insert into sessions (user_id, date, status, started_at, ended_at)
    values (navin, '2026-08-28', 'completed', now(), now() - interval '1 hour');
    raise exception 'FAIL: reversed start/end timestamps were allowed';
  exception when check_violation then
    null; -- expected
  end;

  -- A planned session that never happened is recorded, not absent: repeatedly missing
  -- a day is signal for plan generation.
  insert into sessions (user_id, date, session_name, status)
  values (navin, '2026-08-29', 'Legs', 'missed');
  select count(*) into cnt from sessions where user_id = navin and status = 'missed';
  if cnt <> 1 then
    raise exception 'FAIL: missed session was not recorded (got %)', cnt;
  end if;

  -- Excluding a lift must never destroy its history. This is the same rule the
  -- importer's --prune guard enforces: stop programming it, keep the data.
  update exercises set preference = 'excluded' where id = ex_id;
  select count(*) into cnt from set_logs where exercise_id = ex_id;
  if cnt <> 5 then
    raise exception 'FAIL: excluding an exercise lost its logged sets (% remain)', cnt;
  end if;

  -- ...and an excluded lift drops out of the programmable set.
  select count(*) into cnt
  from exercises where user_id = navin and preference <> 'excluded';
  if cnt <> 0 then
    raise exception 'FAIL: excluded exercise still counted as programmable (%)', cnt;
  end if;
  update exercises set preference = 'neutral' where id = ex_id;

  -- Check-in day must be a valid ISO weekday.
  begin
    update profiles set checkin_dow = 8 where id = navin;
    raise exception 'FAIL: checkin_dow 8 was accepted';
  exception when check_violation then
    null; -- expected
  end;

  -- Per-day duration, with usual_time left null until calendar sync is opted into.
  insert into day_preferences (user_id, dow, can_train, duration_min)
  values (navin, 6, true, 90);
  select count(*) into cnt
  from day_preferences where user_id = navin and dow = 6 and usual_time is null;
  if cnt <> 1 then
    raise exception 'FAIL: day_preferences row not stored as expected';
  end if;

  -- --- coaching rules ---
  --
  -- A rule records what the system learned about reading this user, which is different
  -- from a constraint the user declared. The invariants worth protecting: superseding
  -- keeps history rather than overwriting it, and a rule cannot be stored without the
  -- reasoning that would let someone re-judge it later.
  declare
    rule_a uuid;
    rule_b uuid;
  begin
    insert into coaching_rules (user_id, rule, rationale, origin, exercise_name, source_week)
    values (
      navin,
      'Hold tricep pushdown at 40-45 and progress by reps, never load.',
      'It follows machine extensions in the same session, so its number is fatigue, not strength.',
      'observed', 'Tricep Pushdown (Flat Bar)', 12
    ) returning id into rule_a;

    -- A correction outranks an observation, because the athlete's report beats the model.
    insert into coaching_rules (user_id, rule, rationale, origin, priority)
    values (
      navin,
      'Never schedule leg press the day after PT.',
      'User corrected this directly after it was scheduled wrongly.',
      'correction', 10
    ) returning id into rule_b;

    select count(*) into cnt from coaching_rules where user_id = navin and status = 'active';
    if cnt <> 2 then
      raise exception 'FAIL: expected 2 active rules, got %', cnt;
    end if;

    -- Superseding marks the old rule rather than deleting it: a rule history that cannot
    -- be read is a rule history that cannot be audited.
    update coaching_rules
      set status = 'superseded', superseded_by = rule_b
      where id = rule_a;

    select count(*) into cnt from coaching_rules where user_id = navin and status = 'active';
    if cnt <> 1 then
      raise exception 'FAIL: superseded rule still counted as active (% active)', cnt;
    end if;

    select count(*) into cnt from coaching_rules where id = rule_a;
    if cnt <> 1 then
      raise exception 'FAIL: superseding deleted the original rule';
    end if;

    -- A rule with no rationale cannot be re-judged later, so it is not storable.
    begin
      insert into coaching_rules (user_id, rule, rationale, origin)
      values (navin, 'Do more squats.', 'x', 'observed');
      raise exception 'FAIL: a rule with a one-character rationale was accepted';
    exception when check_violation then
      null; -- expected
    end;

    -- Deleting a superseding rule must not cascade away the rule it replaced.
    delete from coaching_rules where id = rule_b;
    select count(*) into cnt from coaching_rules where id = rule_a;
    if cnt <> 1 then
      raise exception 'FAIL: deleting a superseding rule removed its predecessor';
    end if;
  end;

  -- --- session lifecycle functions ---
  --
  -- The timestamps these write are the reason the functions exist: the original tracker
  -- inferred duration from set ticks and got it wrong. These assertions check the
  -- arithmetic that replaced it, against a real session row rather than in the app.
  declare
    plan_id uuid;
    psess_id uuid;
    live_id uuid;
    again_id uuid;
    banked bigint;
  begin
    perform set_config('request.jwt.claim.sub', navin::text, true);

    -- An earlier assertion leaves a session in flight, and only one is allowed per user.
    update sessions set status = 'abandoned', paused_at = null
    where user_id = navin and status in ('active', 'paused');

    insert into week_plans (user_id, week_number, starts_on, ends_on, status)
    values (navin, 99, '2026-12-07', '2026-12-13', 'active')
    returning id into plan_id;

    insert into planned_sessions
      (user_id, week_plan_id, date, dow, session_name, time_budget_min)
    values (navin, plan_id, '2026-12-09', 'Wed', 'Push', 30)
    returning id into psess_id;

    live_id := start_session(psess_id);
    if live_id is null then
      raise exception 'FAIL: start_session returned nothing';
    end if;

    -- Starting twice must resume, not open a second clock.
    again_id := start_session(psess_id);
    if again_id <> live_id then
      raise exception 'FAIL: start_session created a duplicate instead of resuming';
    end if;

    -- A running session has no duration yet: unknown must stay unknown.
    select active_ms into banked from sessions where id = live_id;
    if banked is not null then
      raise exception 'FAIL: a running session reported a duration (%)', banked;
    end if;

    -- Pause then resume banks the elapsed pause rather than discarding it.
    perform pause_session(live_id);
    update sessions set paused_at = now() - interval '4 minutes' where id = live_id;
    perform resume_session(live_id);

    select paused_ms into banked from sessions where id = live_id;
    if banked < 230000 or banked > 250000 then
      raise exception 'FAIL: expected ~240000ms banked from a 4-minute pause, got %', banked;
    end if;

    -- Logging the same set twice corrects it rather than appending a duplicate.
    perform log_set(live_id, ex_id, 1::smallint, 115, 8::smallint, 1::smallint);
    perform log_set(live_id, ex_id, 1::smallint, 120, 6::smallint, 0::smallint);
    select count(*) into cnt from set_logs where session_id = live_id;
    if cnt <> 1 then
      raise exception 'FAIL: re-logging a set created % rows instead of correcting one', cnt;
    end if;
    select weight_lbs into banked from set_logs where session_id = live_id;
    if banked <> 120 then
      raise exception 'FAIL: re-logging did not overwrite the weight (got %)', banked;
    end if;

    -- Finishing while paused banks the open pause: walking out mid-pause must not count
    -- the walk home as training.
    perform pause_session(live_id);
    update sessions set paused_at = now() - interval '2 minutes' where id = live_id;
    perform finish_session(live_id);

    select paused_ms into banked from sessions where id = live_id;
    if banked < 350000 then
      raise exception 'FAIL: finishing while paused did not bank the open pause (%)', banked;
    end if;

    select active_ms into banked from sessions where id = live_id;
    if banked is null then
      raise exception 'FAIL: a completed session has no duration';
    end if;

    -- Logging into a finished session must fail rather than silently appending.
    begin
      perform log_set(live_id, ex_id, 2::smallint, 100, 10::smallint, null);
      raise exception 'FAIL: logged a set into a completed session';
    exception when raise_exception then
      if sqlerrm like 'FAIL:%' then raise; end if;
    end;

    perform set_config('request.jwt.claim.sub', '', true);
  end;

  raise notice 'PASS: generated columns and constraints behave correctly';
end $$;

-- ---------------------------------------------------------------------------
-- Row-level security, checked as a non-superuser (RLS is bypassed for owners).
-- ---------------------------------------------------------------------------

create role rls_probe nologin;
grant usage on schema public, auth to rls_probe;
grant select, insert, update, delete on all tables in schema public to rls_probe;
-- Production grants this to `authenticated`; the probe stands in for that role, and
-- without it the seed-library assertions below fail on privilege rather than on behaviour.
grant execute on function seed_exercise_library() to rls_probe;
grant execute on function skip_planned_session(date, text) to rls_probe;
grant execute on function unskip_planned_session(date) to rls_probe;

set local role rls_probe;

-- Impersonate the other user; they must see none of Navin's rows.
select set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', true);

do $$
declare
  visible_sets integer;
  visible_sessions integer;
begin
  select count(*) into visible_sets from set_logs;
  select count(*) into visible_sessions from sessions;
  -- new table must be locked down too, not just the original ones
  perform 1 from day_preferences limit 1;
  if found then
    raise exception 'FAIL: RLS leaked day_preferences to another user';
  end if;
  perform 1 from coaching_rules limit 1;
  if found then
    raise exception 'FAIL: RLS leaked coaching_rules to another user';
  end if;
  if visible_sets <> 0 or visible_sessions <> 0 then
    raise exception
      'FAIL: RLS leaked another user''s data (% set_logs, % sessions visible)',
      visible_sets, visible_sessions;
  end if;
  raise notice 'PASS: RLS denies another user';
end $$;

-- Now impersonate Navin; the rows must reappear.
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', true);

do $$
declare
  visible_sets integer;
begin
  -- Asserts that the owner sees their rows, not an exact count: earlier assertions insert
  -- sets of their own, so a hardcoded number breaks whenever a test above adds one — a
  -- failure about bookkeeping rather than about row-level security, which is what this is
  -- actually checking.
  select count(*) into visible_sets from set_logs;
  if visible_sets = 0 then
    raise exception 'FAIL: owner cannot see any of their own sets';
  end if;
  raise notice 'PASS: RLS allows the owner';
end $$;

-- ---------------------------------------------------------------------------
-- The seed library, and the two cases where it must refuse
-- ---------------------------------------------------------------------------
--
-- This is the path that gives a new user any exercises at all, so the negative cases
-- matter as much as the positive one: seeding a user who already has a library would
-- silently add movements the coach may then program, and seeding without a session would
-- mean the user_id came from somewhere other than the caller.

-- Navin already has exercises inserted above, so the function must decline.
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', true);

do $$
declare
  before_n integer;
  got      integer;
  after_n  integer;
begin
  select count(*) into before_n from exercises where user_id = auth.uid();
  if before_n = 0 then
    raise exception 'FAIL: test setup — expected this user to already own exercises';
  end if;

  got := seed_exercise_library();
  select count(*) into after_n from exercises where user_id = auth.uid();

  if got <> 0 then
    raise exception 'FAIL: seeded a user who already had a library (returned %)', got;
  end if;
  if after_n <> before_n then
    raise exception 'FAIL: library changed from % to % on a declined seed', before_n, after_n;
  end if;
  raise notice 'PASS: seed declines a user who already has exercises';
end $$;

-- A genuinely new user gets the whole library, with equipment carried across.
select set_config('request.jwt.claim.sub', '33333333-3333-3333-3333-333333333333', true);

do $$
declare
  got        integer;
  lib_n      integer;
  no_equip   integer;
  groups_n   integer;
  compounds  integer;
begin
  select count(*) into lib_n from exercise_library;
  if lib_n = 0 then
    raise exception 'FAIL: the global library is empty, so this proves nothing';
  end if;

  got := seed_exercise_library();
  if got <> lib_n then
    raise exception 'FAIL: seeded % rows from a library of %', got, lib_n;
  end if;

  -- Equipment is the point of the seed: it is what makes the gate in assemble.ts real.
  -- Only bodyweight movements may be left null.
  select count(*) into no_equip
  from exercises where user_id = auth.uid() and equipment is null and unit <> 'BW';
  if no_equip > 0 then
    raise exception 'FAIL: % seeded non-bodyweight rows have no equipment', no_equip;
  end if;

  -- Every muscle group the principles check must exist, Glutes included.
  select count(distinct muscle_group) into groups_n
  from exercises where user_id = auth.uid()
    and muscle_group in ('Chest','Back','Legs','Glutes','Shoulders','Biceps','Triceps','Core');
  if groups_n <> 8 then
    raise exception 'FAIL: seeded library covers only % of the 8 expected groups', groups_n;
  end if;

  -- A dumbbells-only gym must still get a compound for every primary group, or the plan
  -- cannot be built at all for that user.
  select count(distinct muscle_group) into compounds
  from exercises
  where user_id = auth.uid() and equipment = 'dumbbells' and movement_type = 'compound'
    and muscle_group in ('Chest','Back','Legs','Glutes','Shoulders');
  if compounds <> 5 then
    raise exception
      'FAIL: dumbbells-only covers compounds for only % of 5 primary groups', compounds;
  end if;

  raise notice 'PASS: seed gives a new user the full library, with equipment';
end $$;

-- Running it twice must not duplicate: the second call sees a library and declines.
do $$
declare
  got integer;
begin
  got := seed_exercise_library();
  if got <> 0 then
    raise exception 'FAIL: second seed did not decline (returned %)', got;
  end if;
  raise notice 'PASS: seed is idempotent';
end $$;

-- ---------------------------------------------------------------------------
-- Skipping a prescribed day, and the refusal that matters
-- ---------------------------------------------------------------------------
--
-- The refusal is the point: a day that is both trained and skipped makes adherence
-- uncountable, and nothing downstream would report an error — every rate derived from it
-- would simply be wrong.

select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', true);

do $$
declare
  wp_id   uuid;
  ps_id   uuid;
  sess_id uuid;
  ex_id   uuid;
  skipped timestamptz;
begin
  insert into week_plans (user_id, week_number, starts_on, ends_on, status)
  values (auth.uid(), 900, '2027-02-01', '2027-02-07', 'active')
  returning id into wp_id;

  insert into planned_sessions (user_id, week_plan_id, date, dow, session_name, time_budget_min)
  values (auth.uid(), wp_id, '2027-02-03', 'Wed', 'Lower', 45)
  returning id into ps_id;

  -- A clean skip, with a reason.
  perform skip_planned_session('2027-02-03', '  travelling  ');
  select ps.skipped_at into skipped from planned_sessions ps where ps.id = ps_id;
  if skipped is null then
    raise exception 'FAIL: skip did not record skipped_at';
  end if;
  if (select skip_reason from planned_sessions where id = ps_id) <> 'travelling' then
    raise exception 'FAIL: skip reason was not trimmed to the user''s words';
  end if;

  -- Undo.
  perform unskip_planned_session('2027-02-03');
  if (select skipped_at from planned_sessions where id = ps_id) is not null then
    raise exception 'FAIL: unskip left the day skipped';
  end if;

  -- Now log a set against that day, and the skip must be refused.
  insert into exercises (user_id, name, muscle_group) values (auth.uid(), 'Probe Lift', 'Legs')
  returning id into ex_id;
  insert into sessions (user_id, planned_session_id, date, status)
  values (auth.uid(), ps_id, '2027-02-03', 'completed')
  returning id into sess_id;
  insert into set_logs (user_id, session_id, exercise_id, set_number, weight_lbs, reps)
  values (auth.uid(), sess_id, ex_id, 1, 100, 8);

  begin
    perform skip_planned_session('2027-02-03');
    raise exception 'FAIL: skipped a day that already has logged sets';
  exception
    when others then
      if position('already logged' in sqlerrm) = 0 then raise; end if;
  end;

  -- And a day with no prescription cannot be skipped.
  begin
    perform skip_planned_session('2027-02-05');
    raise exception 'FAIL: skipped a day with nothing prescribed';
  exception
    when others then
      if position('nothing is prescribed' in sqlerrm) = 0 then raise; end if;
  end;

  raise notice 'PASS: skip records, undoes, and refuses a trained or unprescribed day';
end $$;

-- A week can be completed without discarding its prescriptions, which is what a check-in
-- needs: logged sets keep pointing at the planned_session they were performed against.
do $$
declare
  n integer;
begin
  update week_plans set status = 'completed' where user_id = auth.uid() and week_number = 900;
  select count(*) into n
  from planned_sessions ps
  join week_plans wp on wp.id = ps.week_plan_id
  where wp.user_id = auth.uid() and wp.week_number = 900;
  if n = 0 then
    raise exception 'FAIL: completing a week lost its prescriptions';
  end if;
  raise notice 'PASS: a completed week keeps its prescriptions';
end $$;

reset role;

rollback;
