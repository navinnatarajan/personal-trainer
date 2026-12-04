-- Swapping and adding exercises while reviewing a plan, before it is committed.
--
-- Mirrors session_exercise_changes deliberately, and reuses its enum rather than creating
-- a second one — `alter type ... add value` is the migration shape that already failed
-- once between the local harness and a live push, so not minting new enums where an
-- existing one fits is worth more than the tidiness of a dedicated name.
--
-- An OVERLAY rather than an edit of raw_plan. week_plans.raw_plan is the exact JSON the
-- model returned and is the audit trail for a plan that looks wrong; editing it in place
-- would destroy the only record of what was actually prescribed. The overlay is applied
-- when the plan is displayed and again when it is committed, so the model's output and the
-- user's amendments stay separable forever.
--
-- It is also a distinct signal for the learning loop, and a more interesting one than an
-- in-session swap. Changing an exercise at the rack says the gym was busy. Changing it
-- while reviewing the plan says the prescription was wrong, which is a coaching rule
-- waiting to be written.
--
-- Draft plans only. A committed plan has planned_exercises rows that the logger and
-- progression read directly, and in-session swap already covers changing one's mind after
-- the week starts; a second overlay over those rows would be two sources of truth for the
-- same question.
create table if not exists plan_exercise_changes (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users on delete cascade,
  week_plan_id  uuid not null references week_plans on delete cascade,
  -- The session within the week, keyed by its date: raw_plan carries dates, not ids,
  -- because planned_sessions rows do not exist until the plan is committed.
  session_date  date not null,
  exercise_id   uuid not null references exercises on delete restrict,
  change        session_exercise_change not null,

  replaces_exercise_id uuid references exercises on delete set null,

  -- The prescription for an added exercise, snapshotted when it was chosen.
  target_weight numeric(6,2),
  target_reps   text,
  rest_sec      smallint,
  sets          smallint,
  coaching_note text,
  sort_order    smallint,

  created_at    timestamptz not null default now(),

  unique (week_plan_id, session_date, exercise_id, change)
);

create index if not exists plan_exercise_changes_plan_idx
  on plan_exercise_changes (week_plan_id, session_date);

alter table plan_exercise_changes enable row level security;

create policy "own plan exercise changes"
  on plan_exercise_changes
  for all
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

comment on table plan_exercise_changes is
  'Exercises added to or removed from a draft plan during review. Applied as an overlay '
  'over week_plans.raw_plan when displaying and when committing, so the model''s original '
  'output is never overwritten.';

-- ---------------------------------------------------------------------------
-- add
-- ---------------------------------------------------------------------------
create or replace function add_plan_exercise(
  p_week_plan_id  uuid,
  p_session_date  date,
  p_exercise_id   uuid,
  p_target_weight numeric default null,
  p_target_reps   text    default null,
  p_rest_sec      smallint default null,
  p_coaching_note text    default null,
  p_sets          smallint default null,
  p_replaces      uuid    default null,
  p_sort_order    smallint default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user   uuid := auth.uid();
  v_status week_plan_status;
begin
  if v_user is null then
    raise exception 'Not signed in';
  end if;

  select wp.status into v_status
  from week_plans wp
  where wp.id = p_week_plan_id and wp.user_id = v_user;

  if v_status is null then
    raise exception 'That plan does not exist';
  end if;
  if v_status <> 'draft' then
    raise exception 'That plan is % and can no longer be edited here', v_status;
  end if;

  if not exists (select 1 from exercises e where e.id = p_exercise_id) then
    raise exception 'That exercise does not exist';
  end if;

  -- Re-adding something removed un-removes it rather than stacking a contradictory pair.
  delete from plan_exercise_changes
  where week_plan_id = p_week_plan_id
    and session_date = p_session_date
    and exercise_id = p_exercise_id
    and change = 'removed';

  insert into plan_exercise_changes (
    user_id, week_plan_id, session_date, exercise_id, change, replaces_exercise_id,
    target_weight, target_reps, rest_sec, coaching_note, sets, sort_order
  )
  values (
    v_user, p_week_plan_id, p_session_date, p_exercise_id, 'added', p_replaces,
    p_target_weight, p_target_reps, p_rest_sec, p_coaching_note, p_sets, p_sort_order
  )
  on conflict (week_plan_id, session_date, exercise_id, change) do nothing;
end;
$$;

-- ---------------------------------------------------------------------------
-- remove
-- ---------------------------------------------------------------------------
create or replace function remove_plan_exercise(
  p_week_plan_id uuid,
  p_session_date date,
  p_exercise_id  uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user   uuid := auth.uid();
  v_status week_plan_status;
begin
  if v_user is null then
    raise exception 'Not signed in';
  end if;

  select wp.status into v_status
  from week_plans wp
  where wp.id = p_week_plan_id and wp.user_id = v_user;

  if v_status is null then
    raise exception 'That plan does not exist';
  end if;
  if v_status <> 'draft' then
    raise exception 'That plan is % and can no longer be edited here', v_status;
  end if;

  delete from plan_exercise_changes
  where week_plan_id = p_week_plan_id
    and session_date = p_session_date
    and exercise_id = p_exercise_id
    and change = 'added';

  insert into plan_exercise_changes (user_id, week_plan_id, session_date, exercise_id, change)
  values (v_user, p_week_plan_id, p_session_date, p_exercise_id, 'removed')
  on conflict (week_plan_id, session_date, exercise_id, change) do nothing;
end;
$$;

-- ---------------------------------------------------------------------------
-- swap
-- ---------------------------------------------------------------------------
create or replace function swap_plan_exercise(
  p_week_plan_id  uuid,
  p_session_date  date,
  p_out           uuid,
  p_in            uuid,
  p_target_weight numeric default null,
  p_target_reps   text    default null,
  p_rest_sec      smallint default null,
  p_coaching_note text    default null,
  p_sets          smallint default null,
  p_sort_order    smallint default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_out = p_in then
    raise exception 'Cannot swap an exercise for itself';
  end if;
  perform remove_plan_exercise(p_week_plan_id, p_session_date, p_out);
  perform add_plan_exercise(
    p_week_plan_id, p_session_date, p_in, p_target_weight, p_target_reps, p_rest_sec,
    p_coaching_note, p_sets, p_out, p_sort_order
  );
end;
$$;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function add_plan_exercise(uuid, date, uuid, numeric, text, smallint, text, smallint, uuid, smallint) to authenticated;
    grant execute on function remove_plan_exercise(uuid, date, uuid) to authenticated;
    grant execute on function swap_plan_exercise(uuid, date, uuid, uuid, numeric, text, smallint, text, smallint, smallint) to authenticated;
  end if;
end;
$$;
