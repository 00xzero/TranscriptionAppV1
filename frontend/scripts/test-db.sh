#!/usr/bin/env bash
# Database tests: catalogue checks, every smoke script and the concurrency
# tests, against a local Supabase database. LOCAL DATABASES ONLY.
#
# Each smoke script rolls itself back, and each concurrency test deletes the
# account it creates, so this never touches existing data or the test user.
# A concurrency test killed hard (kill -9) can leave its account behind;
# remove those with:
#   DELETE FROM public.app_users WHERE id IN ('11000000-0000-0000-0000-000000000001',
#     'd9000000-0000-4000-8000-0000000000c1', 'c0000000-0000-4000-8000-00000000000a');
#
#   npm run test:db            # the running local stack (infra/start-local.sh)
#   npm run test:db:clean      # a throwaway stack built from the migrations
#
# SUPABASE_DB_CONTAINER and SUPABASE_DB_URL name another local stack.
set -euo pipefail

SCRIPTS="$(cd "$(dirname "$0")" && pwd)"
FRONTEND="$(dirname "$SCRIPTS")"
export SUPABASE_DB_CONTAINER="${SUPABASE_DB_CONTAINER:-supabase_db_transcription-app-local}"
export SUPABASE_DB_URL="${SUPABASE_DB_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}"

if ! docker inspect -f '{{.State.Running}}' "$SUPABASE_DB_CONTAINER" 2>/dev/null | grep -q true; then
  echo "Database container $SUPABASE_DB_CONTAINER is not running." >&2
  echo "Start the local stack (infra/start-local.sh) or run npm run test:db:clean." >&2
  exit 1
fi

failures=()
run() {
  local name="$1"; shift
  printf '%-48s' "$name"
  local out
  if out=$("$@" 2>&1); then
    echo "ok"
  else
    echo "FAILED"
    echo "$out" | tail -20 | sed 's/^/    /'
    failures+=("$name")
  fi
}

psql_file() {
  docker exec -i "$SUPABASE_DB_CONTAINER" psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 < "$1"
}

run db-checks.sql psql_file "$SCRIPTS/db-checks.sql"
for file in "$SCRIPTS"/smoke-test-*.sql; do
  run "$(basename "$file")" psql_file "$file"
done
run smoke-test-projects-concurrency.ts \
  bash -c "cd '$FRONTEND' && npx --no-install tsx scripts/smoke-test-projects-concurrency.ts"
for file in "$SCRIPTS"/concurrency-test-*.sh; do
  run "$(basename "$file")" bash "$file"
done

if [ ${#failures[@]} -gt 0 ]; then
  echo
  echo "${#failures[@]} failed: ${failures[*]}"
  exit 1
fi
echo
echo "All database tests passed."
