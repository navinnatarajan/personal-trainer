-- Session lifecycle as database functions.
--
-- Every timestamp here comes from `now()` inside Postgres, never from the client. A phone
-- with a wrong clock, a timezone that changes mid-session, or a browser tab resumed hours
-- later must not be able to corrupt a duration — and the duration is the whole reason
-- this exists, since the original tracker inferred it from set ticks and got it wrong.
--
-- These are `security definer` so they can enforce ownership themselves rather than
-- relying on the caller to scope correctly, and every one checks auth.uid().

-- ---------------------------------------------------------------------------
-- start
-- ---------------------------------------------------------------------------
create or replace function start_session(p_planned_session_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_date date;
  v_name text;
  v_existing uuid;
  v_id uuid;
begin
  if v_user is null then
    raise exception 'Not signed in';
  end if;

  select ps.date, ps.session_name into v_date, v_name
  from planned_sessions ps
  where ps.id = p_planned_session_id and ps.user_id = v_user;

  if v_date is null then
    raise exception 'That session does not exist';
  end if;

  -- Resume rather than duplicate. Reopening the page mid-session, or tapping Start twice,
  -- must land on the session already running instead of opening a second clock — which
  -- the partial unique index would reject anyway, but as an error rather than a resume.
  select s.id into v_existing
  from sessions s
  where s.user_id = v_user
    and s.planned_session_id = p_planned_session_id
    and s.status in ('active', 'paused');

  if v_existing is not null then
    return v_existing;
  end if;

  insert into sessions (user_id, planned_session_id, date, session_name, status, started_at)
  values (v_user, p_planned_session_id, v_date, v_name, 'active', now())
  returning id into v_id;

  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- pause / resume
-- ---------------------------------------------------------------------------
create or replace function pause_session(p_session_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'Not signed in'; end if;

  update sessions
  set status = 'paused', paused_at = now()
  where id = p_session_id and user_id = v_user and status = 'active';

  if not found then
    raise exception 'That session is not running';
  end if;
end;
$$;

create or replace function resume_session(p_session_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'Not signed in'; end if;

  -- Bank the elapsed pause before clearing it, so paused time accumulates across several
  -- interruptions rather than only counting the last one.
  update sessions
  set status = 'active',
      paused_ms = paused_ms + greatest(
        0, (extract(epoch from (now() - coalesce(paused_at, now()))) * 1000)::bigint
      ),
      paused_at = null
  where id = p_session_id and user_id = v_user and status = 'paused';

  if not found then
    raise exception 'That session is not paused';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- finish
-- ---------------------------------------------------------------------------
create or replace function finish_session(p_session_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'Not signed in'; end if;

  -- Finishing while paused banks the open pause first. Otherwise pausing and walking out
  -- would silently count the walk home as training time.
  update sessions
  set paused_ms = paused_ms + case
        when status = 'paused' then greatest(
          0, (extract(epoch from (now() - coalesce(paused_at, now()))) * 1000)::bigint
        )
        else 0
      end,
      paused_at = null,
      status = 'completed',
      ended_at = now()
  where id = p_session_id and user_id = v_user and status in ('active', 'paused');

  if not found then
    raise exception 'That session is not running';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- log a set
-- ---------------------------------------------------------------------------
create or replace function log_set(
  p_session_id uuid,
  p_exercise_id uuid,
  p_set_number smallint,
  p_weight numeric,
  p_reps smallint,
  p_rir smallint default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'Not signed in'; end if;

  if not exists (
    select 1 from sessions
    where id = p_session_id and user_id = v_user and status in ('active', 'paused')
  ) then
    raise exception 'That session is not running';
  end if;

  -- Upsert on the natural key: correcting a set you already logged must overwrite it
  -- rather than appending a second row for the same set number.
  insert into set_logs (
    user_id, session_id, exercise_id, set_number, weight_lbs, reps, rir, logged_at
  )
  values (v_user, p_session_id, p_exercise_id, p_set_number, p_weight, p_reps, p_rir, now())
  on conflict (session_id, exercise_id, set_number) do update
  set weight_lbs = excluded.weight_lbs,
      reps = excluded.reps,
      rir = excluded.rir,
      logged_at = now();
end;
$$;

-- ---------------------------------------------------------------------------
-- un-log a set
-- ---------------------------------------------------------------------------
create or replace function unlog_set(
  p_session_id uuid,
  p_exercise_id uuid,
  p_set_number smallint
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'Not signed in'; end if;

  delete from set_logs
  where user_id = v_user
    and session_id = p_session_id
    and exercise_id = p_exercise_id
    and set_number = p_set_number;
end;
$$;

-- Supabase provides the `authenticated` role; the local verification harness does not.
-- Guarded so the same migration applies in both, rather than keeping two versions of it.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function start_session(uuid) to authenticated;
    grant execute on function pause_session(uuid) to authenticated;
    grant execute on function resume_session(uuid) to authenticated;
    grant execute on function finish_session(uuid) to authenticated;
    grant execute on function log_set(uuid, uuid, smallint, numeric, smallint, smallint) to authenticated;
    grant execute on function unlog_set(uuid, uuid, smallint) to authenticated;
  end if;
end $$;
