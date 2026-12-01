-- The correction history.
--
-- Everything before this migration is a *state snapshot*: what is true about the user
-- right now — baselines, restrictions, schedule, logged sets. That is what
-- lib/coach/assemble.ts builds, and it is why plans can be correct while still feeling
-- generic.
--
-- What makes coaching feel personal is the accumulated record of what was tried, what was
-- wrong, who was right, and what rule got written as a result. Fourteen weeks of real
-- coaching produced roughly thirty such rules (docs/method/), almost none of which are
-- derivable from the snapshot. Nothing in the app could create or store one.
--
-- A rule is distinct from a durable constraint. A constraint is something the user
-- declares and the coach obeys ("no calf raises"). A rule is something the *system*
-- learned about how to read this person's data ("the second tricep exercise in a session
-- is not a strength measurement"). Constraints come from the athlete; rules come from
-- being wrong and noticing.

create type rule_origin as enum (
  -- The coach noticed a prescription and an outcome disagreeing.
  'observed',
  -- The user corrected the coach. Highest authority: the athlete's report outranks the
  -- model, every time.
  'correction',
  -- The user stated it directly as a standing preference.
  'stated'
);

create type rule_status as enum ('active', 'superseded', 'retired');

create table coaching_rules (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users on delete cascade,

  -- The rule itself, in the imperative, as the coach should read it. One sentence.
  rule        text not null,
  -- Why it exists: the observation that produced it. Without this a rule cannot be
  -- re-judged later, and a rule nobody can re-judge is a rule nobody can retire.
  rationale   text not null,

  origin      rule_origin not null,
  status      rule_status not null default 'active',

  -- Narrows the rule to one lift where it applies to one lift. Null means it governs the
  -- whole programme. Kept as a name rather than a foreign key: a rule should survive an
  -- exercise being renamed or removed from the library.
  exercise_name text,

  -- What the rule came from, so it can be traced.
  source_week  integer,
  source_note  text,

  -- Higher wins when two rules conflict. Corrections outrank observations by default,
  -- because the athlete's report outranks the model.
  priority    smallint not null default 0,

  -- Set when a later rule replaces this one, so the history stays readable rather than
  -- being overwritten.
  superseded_by uuid references coaching_rules on delete set null,

  created_at  timestamptz not null default now(),
  -- Last time the rule was confirmed by an outcome. A rule that has not been relevant in
  -- months is a candidate for retirement rather than permanent prompt weight.
  last_seen_at timestamptz,

  constraint coaching_rules_rule_length check (char_length(rule) between 10 and 400),
  constraint coaching_rules_rationale_length check (char_length(rationale) between 10 and 1000)
);

comment on table coaching_rules is
  'what the system learned about reading this user, as opposed to what is true about them';
comment on column coaching_rules.origin is
  'correction outranks observed: the athlete''s report beats the model every time';

-- Active rules are read on every generation; the rest are history.
create index coaching_rules_active
  on coaching_rules (user_id, priority desc, created_at desc)
  where status = 'active';

alter table coaching_rules enable row level security;
create policy coaching_rules_owner on coaching_rules
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());
