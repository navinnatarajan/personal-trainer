-- Activities as part of the check-in, not prose.
--
-- No column change: `checkins.user_constraints` is jsonb and each day gains an
-- `activities` array. The comment is the point — this column is read by the planner, and a
-- shape nobody wrote down is a shape the next person guesses at.
--
-- Why it exists. A user's check-in said "PT on Tuesday, travelling Wednesday, hotel gym
-- Friday". The only place to put that was the free-text note, and a later regenerate
-- submitted an empty note which overwrote it. The coach then had no idea Tuesday was PT
-- and scheduled loaded leg work on the Wednesday — a stored coaching rule says never to do
-- that, and it was a rule applied to information that no longer existed.
--
-- Prose is the right home for things with no shape: soreness, a mood, a borrowed gym.
-- "Tuesday is PT" has a shape, and anything with a shape survives being overwritten.
--
-- Activities are deliberately independent of `canTrain`. A PT Tuesday with no gym session
-- is still load to program around, and the day list only ever carried trainable days.

comment on column checkins.user_constraints is
  'this week''s availability, overriding day_preferences for this week only: '
  '{"days":[{"dow":1,"canTrain":true,"durationMin":45,'
  '"activities":[{"kind":"pt","name":"PT","minutes":45}]}, ...]}. '
  'dow is ISO, 1 Monday through 7 Sunday. kind is one of pt|sport|cardio|walk|other. '
  'activities apply whether or not canTrain is true — PT on a rest day is still load. '
  'An absent or empty days array means the standing preference applies.';
