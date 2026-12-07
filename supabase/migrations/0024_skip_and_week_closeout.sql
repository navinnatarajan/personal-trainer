-- Skipping a prescribed day, and closing a week out.
--
-- Two gaps found by trying to run a real check-in on 6 Dec:
--
-- 1. A prescribed day that did not happen had no resolution. Sunday's "Lower + Back
--    Width" had no session and no way to say it was skipped on purpose, so it stayed
--    indefinitely pending — and the coach could not tell a deliberate skip from a
--    forgotten one, which are opposite signals. One means "I made a call", the other
--    means "this day is unreliable, stop scheduling it".
--
-- 2. The week itself was never closed. `week_plan_status` has had 'completed' since 0001
--    and nothing ever set it, so the only two things a check-in could do to a finished
--    week were leave it active or discard it — and discarding deletes prescriptions that
--    logged sets point at.

alter table planned_sessions
  add column skipped_at  timestamptz,
  add column skip_reason text;

comment on column planned_sessions.skipped_at is
  'set when the user deliberately skips this prescribed day; null means still pending or done';
comment on column planned_sessions.skip_reason is
  'optional, the user''s own words — a skip with a reason is a coaching input, not just an absence';

-- A skipped day cannot also have been trained. Enforced here rather than in the action,
-- because the two together would make adherence uncountable: the day would be both
-- completed and refused, and every rate derived from it would be wrong in a way no test
-- would catch.
create or replace function skip_planned_session(
  p_date        date,
  p_reason      text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  uid     uuid := auth.uid();
  ps_id   uuid;
  n_sets  integer;
begin
  if uid is null then
    raise exception 'not signed in';
  end if;

  select ps.id into ps_id
  from planned_sessions ps
  where ps.user_id = uid and ps.date = p_date
  limit 1;

  if ps_id is null then
    raise exception 'nothing is prescribed for %', p_date;
  end if;

  select count(*) into n_sets
  from set_logs sl
  join sessions s on s.id = sl.session_id
  where s.user_id = uid and s.date = p_date;

  if n_sets > 0 then
    raise exception 'cannot skip %: % sets are already logged against it', p_date, n_sets;
  end if;

  update planned_sessions
  set skipped_at = now(), skip_reason = nullif(btrim(coalesce(p_reason, '')), '')
  where id = ps_id;

  return ps_id;
end;
$$;

comment on function skip_planned_session is
  'marks a prescribed day skipped on purpose; refuses if sets are already logged for it';

create or replace function unskip_planned_session(p_date date) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  uid   uuid := auth.uid();
  ps_id uuid;
begin
  if uid is null then
    raise exception 'not signed in';
  end if;

  update planned_sessions
  set skipped_at = null, skip_reason = null
  where user_id = uid and date = p_date
  returning id into ps_id;

  if ps_id is null then
    raise exception 'nothing is prescribed for %', p_date;
  end if;

  return ps_id;
end;
$$;

comment on function unskip_planned_session is
  'undoes a skip — skipping is one tap, so undoing it has to be too';

-- Supabase provides the `authenticated` role; the local verification harness does not.
revoke all on function skip_planned_session(date, text) from public;
revoke all on function unskip_planned_session(date) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function skip_planned_session(date, text) to authenticated;
    grant execute on function unskip_planned_session(date) to authenticated;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- A week that is over
-- ---------------------------------------------------------------------------
--
-- No schema change needed, and that is the note worth leaving: 'completed' has been in
-- `week_plan_status` since 0001 and nothing ever wrote it. The fix is in the check-in
-- action, which now moves the outgoing week to 'completed' instead of discarding it — the
-- prescriptions stay, so adherence stays computable and logged sets keep the
-- planned_session_id they point at.
--
-- Verified in supabase/test/verify_schema.sql: completing a week keeps its prescriptions.
