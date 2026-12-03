-- A self-reported session duration, for history the app did not time itself.
--
-- `active_ms` is generated from started_at/ended_at and is the authority whenever the
-- session ran through the app's own clock. Imported history has neither timestamp — the
-- time of day genuinely is not known and must not be invented — but the *duration* often
-- is known, and it is load-bearing here: every plan is built around a time budget, and
-- lib/coach/derive.ts reports a median session length to the coach. That median has been
-- null for the whole life of the app, because no historical session carries a clock.
--
-- Keeping this in its own column rather than synthesising started_at/ended_at preserves
-- the distinction between "timed by the app" and "the user said it took about this long".
alter table sessions
  add column if not exists reported_duration_min smallint
    check (reported_duration_min is null or reported_duration_min between 1 and 600);

comment on column sessions.reported_duration_min is
  'Self-reported session length in minutes, for imported history with no in-app clock. '
  'active_ms takes precedence wherever it is present.';
