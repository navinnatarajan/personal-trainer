-- Adding, removing and swapping exercises inside a running session.
--
-- Same conventions as 0011: `security definer`, every function checks auth.uid() itself
-- rather than trusting the caller to scope correctly, and every validation that matters
-- lives here rather than in the client. A logger used one-handed at a rack will send a
-- double tap sooner or later.

-- ---------------------------------------------------------------------------
-- add
-- ---------------------------------------------------------------------------
-- Adding an exercise that was previously removed un-removes it rather than stacking a
-- contradictory pair of rows: the user's intent is "I want this in the session", and
-- which of the two ways they got there is not worth recording.
create or replace function add_session_exercise(
  p_session_id    uuid,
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
  v_status session_status;
begin
  if v_user is null then
    raise exception 'Not signed in';
  end if;

  select s.status into v_status
  from sessions s
  where s.id = p_session_id and s.user_id = v_user;

  if v_status is null then
    raise exception 'That session does not exist';
  end if;

  -- A finished session is a record, not a workspace. Editing it after the fact would
  -- change what the coach believes was done without any corresponding sets.
  if v_status not in ('active', 'paused') then
    raise exception 'That session is not running any more';
  end if;

  if not exists (select 1 from exercises e where e.id = p_exercise_id) then
    raise exception 'That exercise does not exist';
  end if;

  delete from session_exercise_changes
  where session_id = p_session_id and exercise_id = p_exercise_id and change = 'removed';

  insert into session_exercise_changes (
    user_id, session_id, exercise_id, change, replaces_exercise_id,
    target_weight, target_reps, rest_sec, coaching_note, sets, sort_order
  )
  values (
    v_user, p_session_id, p_exercise_id, 'added', p_replaces,
    p_target_weight, p_target_reps, p_rest_sec, p_coaching_note, p_sets, p_sort_order
  )
  on conflict (session_id, exercise_id, change) do nothing;
end;
$$;

-- ---------------------------------------------------------------------------
-- remove
-- ---------------------------------------------------------------------------
-- Removing something that was added just deletes the add. Removing a planned exercise
-- records a 'removed' row, because the prescription itself cannot be edited from here.
create or replace function remove_session_exercise(
  p_session_id  uuid,
  p_exercise_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user   uuid := auth.uid();
  v_status session_status;
  v_sets   int;
begin
  if v_user is null then
    raise exception 'Not signed in';
  end if;

  select s.status into v_status
  from sessions s
  where s.id = p_session_id and s.user_id = v_user;

  if v_status is null then
    raise exception 'That session does not exist';
  end if;

  if v_status not in ('active', 'paused') then
    raise exception 'That session is not running any more';
  end if;

  -- Refuse while work is logged against it. Removing it would hide sets that exist, and
  -- the sets are the thing we most want never to lose. Unlog them first and the removal
  -- goes through.
  select count(*) into v_sets
  from set_logs sl
  where sl.session_id = p_session_id and sl.exercise_id = p_exercise_id;

  if v_sets > 0 then
    raise exception 'That exercise has % logged set(s). Undo them first.', v_sets;
  end if;

  delete from session_exercise_changes
  where session_id = p_session_id and exercise_id = p_exercise_id and change = 'added';

  insert into session_exercise_changes (user_id, session_id, exercise_id, change)
  values (v_user, p_session_id, p_exercise_id, 'removed')
  on conflict (session_id, exercise_id, change) do nothing;
end;
$$;

-- ---------------------------------------------------------------------------
-- swap
-- ---------------------------------------------------------------------------
-- One statement so a swap cannot half-apply and leave the session with both exercises or
-- neither. The new one inherits the position and set count of what it replaced, so it
-- lands where the old one was instead of at the end.
create or replace function swap_session_exercise(
  p_session_id    uuid,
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

  perform remove_session_exercise(p_session_id, p_out);
  perform add_session_exercise(
    p_session_id, p_in, p_target_weight, p_target_reps, p_rest_sec,
    p_coaching_note, p_sets, p_out, p_sort_order
  );
end;
$$;

-- Matches 0011: the role exists in Supabase but not in the local verification harness.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function add_session_exercise(uuid, uuid, numeric, text, smallint, text, smallint, uuid, smallint) to authenticated;
    grant execute on function remove_session_exercise(uuid, uuid) to authenticated;
    grant execute on function swap_session_exercise(uuid, uuid, uuid, numeric, text, smallint, text, smallint, smallint) to authenticated;
  end if;
end;
$$;
