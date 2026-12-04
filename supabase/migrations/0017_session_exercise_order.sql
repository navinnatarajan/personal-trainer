-- Per-session ordering overrides, for "do this next".
--
-- The prescription's own sort_order is the coach's intent and is not edited from the gym:
-- a plan that silently rewrites itself is no longer a record of what was prescribed, and
-- the prescribed-versus-actual comparison is the whole basis of the learning loop.
--
-- A separate table rather than a third value on session_exercise_change, deliberately.
-- `alter type ... add value` interacts badly with running inside a transaction, and
-- scripts/verify-schema.sh applies every migration with --single-transaction precisely to
-- match how `supabase db push` behaves. An earlier enum migration passed the harness under
-- autocommit and then failed live; this avoids re-running that experiment.
create table if not exists session_exercise_order (
  session_id  uuid not null references sessions on delete cascade,
  exercise_id uuid not null references exercises on delete cascade,
  user_id     uuid not null references auth.users on delete cascade,
  sort_order  smallint not null,
  created_at  timestamptz not null default now(),
  primary key (session_id, exercise_id)
);

alter table session_exercise_order enable row level security;

create policy "own session exercise order"
  on session_exercise_order
  for all
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

comment on table session_exercise_order is
  'Overrides the display order of exercises within one session. Applies to planned and '
  'added exercises alike; absent means use the prescription''s order.';

-- Upsert, because tapping "do this next" twice on the same exercise is not an error.
create or replace function set_session_exercise_order(
  p_session_id  uuid,
  p_exercise_id uuid,
  p_sort_order  smallint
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

  if v_status not in ('active', 'paused') then
    raise exception 'That session is not running any more';
  end if;

  insert into session_exercise_order (session_id, exercise_id, user_id, sort_order)
  values (p_session_id, p_exercise_id, v_user, p_sort_order)
  on conflict (session_id, exercise_id)
  do update set sort_order = excluded.sort_order;
end;
$$;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function set_session_exercise_order(uuid, uuid, smallint) to authenticated;
  end if;
end;
$$;
