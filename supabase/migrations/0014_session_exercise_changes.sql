-- In-session deviations from the prescription: exercises added, and exercises swapped out.
--
-- Driven by the first real gym session. Two things happened that the app had no way to
-- record: he added incline bicep curls because he had trained lats the day before, and he
-- did barbell incline bench instead of the prescribed Hammer incline because of what was
-- free. Both are normal. A logger that cannot express them forces a choice between
-- logging the session wrongly and not logging it.
--
-- This has to persist rather than live in client state: gym wifi drops, phones lock, and
-- a swap lost on reload would leave the prescribed exercise sitting there as undone work.
--
-- It is also the signal the learning loop needs. Steps 3, 4 and 6 of the coaching method
-- compare prescribed against actual and propose a rule where they disagree; "he swapped
-- the Hammer incline for the barbell three weeks running" is exactly that input. Storing
-- deviations as data rather than inferring them from missing sets is what makes that
-- possible, because an exercise with no sets is ambiguous today — skipped, swapped, or
-- simply not reached yet.
create type session_exercise_change as enum ('added', 'removed');

create table if not exists session_exercise_changes (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users on delete cascade,
  session_id  uuid not null references sessions on delete cascade,
  exercise_id uuid not null references exercises on delete restrict,
  change      session_exercise_change not null,

  -- Set on an 'added' row when the add is one half of a swap. The other half is a
  -- 'removed' row for this exercise. Kept as a link rather than a third enum value so a
  -- plain add and a swap-in are the same kind of thing to every reader.
  replaces_exercise_id uuid references exercises on delete set null,

  -- The prescription for an added exercise, snapshotted at the moment it was added.
  --
  -- Deliberately a snapshot rather than recomputed on load. Recomputing would mean
  -- assembling the full coach context on the gym page, which is six queries to answer a
  -- question that cannot change mid-session. It is also the more honest record: this is
  -- what the app actually suggested at the time.
  target_weight numeric(6,2),
  target_reps   text,
  rest_sec      smallint,
  coaching_note text,

  -- Where it sits in the session. A swap-in inherits the position of what it replaced.
  sets        smallint,
  sort_order  smallint,

  created_at  timestamptz not null default now(),

  -- One decision per exercise per session. Adding something twice is a mis-tap, not an
  -- intent, and removing twice is meaningless.
  unique (session_id, exercise_id, change)
);

create index if not exists session_exercise_changes_session_idx
  on session_exercise_changes (session_id);

alter table session_exercise_changes enable row level security;

create policy "own session exercise changes"
  on session_exercise_changes
  for all
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

comment on table session_exercise_changes is
  'Exercises added to or removed from a session after it started. The logger shows '
  '(planned + added) - removed. Also the prescribed-vs-actual signal for the coaching '
  'rule proposals.';
