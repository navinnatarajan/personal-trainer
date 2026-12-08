#!/usr/bin/env bash
#
# Every check, in one command, with a verdict at the end.
#
# This exists because of two failures that were about *seeing* rather than about code.
# A stale assertion sat red for a day because the gate was run as
# `... && npx vitest run | tail -3`, and `tail` showed the timing line while hiding the
# failure above it. And an integration test sat red for two days because `npm test`
# excludes that suite by design, so a green unit run read as a green project.
#
# So: no pipes, nothing truncated, both suites, and a summary that states what ran.
set -u

cd "$(dirname "$0")/.."

fail=0
run() {
  local name="$1"; shift
  printf '\n──── %s\n' "$name"
  if "$@"; then
    printf '✓ %s\n' "$name"
  else
    printf '✗ %s FAILED\n' "$name"
    fail=1
  fi
}

run "typecheck"    npx tsc --noEmit
run "lint"         npx eslint .
run "unit tests"   npx vitest run

# Integration needs secrets and the live project. Skipped loudly rather than silently, so
# a green run never implies more than it checked.
if [ -f .env.local ]; then
  run "integration tests" npx vitest run --config vitest.integration.config.mts
else
  printf '\n──── integration tests\n! skipped: no .env.local\n'
fi

printf '\n════ '
if [ "$fail" -eq 0 ]; then
  printf 'all checks passed\n'
else
  printf 'SOMETHING FAILED — see above\n'
fi
exit "$fail"
