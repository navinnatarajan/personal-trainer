-- A session is dated when it happened, not when it was scheduled.
--
-- start_session copied planned_sessions.date onto the session row, so training Friday's
-- prescription on Thursday recorded a Friday session. Every downstream number inherits
-- that: the attendance chart puts the work on the wrong day, days-since-trained is wrong,
-- and performed order within a week is wrong.
--
-- The two facts are already separate in the schema and were simply conflated here:
-- `planned_session_id` says what was trained, `date` says when. planned_session_id has
-- been nullable since 0001 precisely because unplanned visits happen; this is the same
-- idea applied to a planned session done on a different day.
--
-- The date comes from the user's own timezone, not current_date, which is UTC: between
-- local midnight and UTC midnight those differ, and a late-evening session would be filed
-- tomorrow. Same reasoning as lib/coach/assemble.ts's todayInTimezone, which exists
-- because toISOString() once reported eleven sessions as ten.
create or replace function start_session(p_planned_session_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_planned_date date;
  v_name text;
  v_tz text;
  v_today date;
  v_existing uuid;
  v_id uuid;
begin
  if v_user is null then
    raise exception 'Not signed in';
  end if;

  select ps.date, ps.session_name into v_planned_date, v_name
  from planned_sessions ps
  where ps.id = p_planned_session_id and ps.user_id = v_user;

  if v_planned_date is null then
    raise exception 'That session does not exist';
  end if;

  select coalesce(p.timezone, 'UTC') into v_tz from profiles p where p.id = v_user;
  v_today := (now() at time zone coalesce(v_tz, 'UTC'))::date;

  -- Resume rather than duplicate. Reopening the page mid-session, or tapping Start twice,
  -- must land on the session already running instead of opening a second clock.
  select s.id into v_existing
  from sessions s
  where s.user_id = v_user
    and s.planned_session_id = p_planned_session_id
    and s.status in ('active', 'paused');

  if v_existing is not null then
    return v_existing;
  end if;

  insert into sessions (user_id, planned_session_id, date, session_name, status, started_at)
  values (v_user, p_planned_session_id, v_today, v_name, 'active', now())
  returning id into v_id;

  return v_id;
end;
$$;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function start_session(uuid) to authenticated;
  end if;
end;
$$;
