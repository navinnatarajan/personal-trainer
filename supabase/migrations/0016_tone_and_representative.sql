-- Two unrelated columns, one migration: a coaching voice, and a way to say a session was
-- not representative.

-- ---------------------------------------------------------------------------
-- 1. Coaching tone
-- ---------------------------------------------------------------------------
-- Two values rather than the four that were floated. Four voices is four prompt variants
-- to read and form an opinion about, and the opinion never arrives.
create type coaching_tone as enum ('professional', 'sassy');

alter table profiles
  add column if not exists tone coaching_tone not null default 'professional';

comment on column profiles.tone is
  'Voice for coaching notes, week notes and the spoken recap. Rendered into the volatile '
  'context block, never the cached system prefix — see lib/coach/prompts.ts.';

-- ---------------------------------------------------------------------------
-- 2. Was this session representative?
-- ---------------------------------------------------------------------------
-- lib/progression.ts takes the most recent session for a lift as its reference,
-- unconditionally. On 3 Dec that turned a deliberately light 115 lb bench — first session
-- back after illness — into the new working weight, discarding the 130 earned on 20 Nov.
-- It would do the same after any session shortened by a crowded gym, or any lift pushed
-- late that was meant to be first.
--
-- A flag the user sets, not an inference. A weight drop cannot be distinguished from a
-- genuine regression by looking at it, and guessing wrong in the regression direction
-- means prescribing a weight they cannot lift.
--
-- Default true: the common case is an ordinary session, and requiring a confirmation on
-- every one would train the user to dismiss it.
alter table sessions
  add column if not exists representative boolean not null default true;

comment on column sessions.representative is
  'False for a session the user marked as not reflecting their current capacity — a '
  'deliberate deload, a crowded gym, an illness. Still counts for attendance and still '
  'appears in history; excluded from being progression''s reference session.';

create index if not exists sessions_representative_idx
  on sessions (user_id, representative)
  where representative = false;
