#!/usr/bin/env bash
# Database tests: catalogue checks, every smoke script, the concurrency tests
# and the generated types check, against a local Supabase database. LOCAL
# DATABASES ONLY.
#
# Each smoke script rolls itself back, and each concurrency test deletes the
# account it creates, so this never touches existing data or the test user.
# A concurrency test killed hard (kill -9) can leave its account behind;
# remove those with:
#   DELETE FROM public.app_users WHERE id IN ('11000000-0000-0000-0000-000000000001',
#     'd9000000-0000-4000-8000-0000000000c1', 'd9000000-0000-4000-8000-0000000000e1',
#     'c0000000-0000-4000-8000-00000000000a', 'c0000000-0000-4000-8000-0000000000b1');
#
#   npm run test:db            # the running local stack (infra/start-local.sh)
#   npm run test:db:clean      # a throwaway stack built from the migrations
#
# SUPABASE_WORKDIR names another local stack by its folder (the one holding
# supabase/config.toml). Every test runs against that one stack: its container
# comes from the folder's project_id, and its URL from the container's port.
# SUPABASE_DB_CONTAINER, if set, must name the same stack; SUPABASE_DB_URL, if
# set, must be exactly the URL built from it (a URL can carry its own host or
# database in its options, so its port alone proves nothing).
set -euo pipefail

SCRIPTS="$(cd "$(dirname "$0")" && pwd)"
FRONTEND="$(dirname "$SCRIPTS")"
export SUPABASE_WORKDIR="${SUPABASE_WORKDIR:-$(dirname "$FRONTEND")/infra}"

project_id="$(sed -n 's/^project_id = "\(.*\)"$/\1/p' "$SUPABASE_WORKDIR/supabase/config.toml" 2>/dev/null || true)"
if [ -z "$project_id" ]; then
  echo "No project_id in $SUPABASE_WORKDIR/supabase/config.toml." >&2
  exit 1
fi
container="supabase_db_$project_id"
if [ -n "${SUPABASE_DB_CONTAINER:-}" ] && [ "$SUPABASE_DB_CONTAINER" != "$container" ]; then
  echo "SUPABASE_DB_CONTAINER is $SUPABASE_DB_CONTAINER, but $SUPABASE_WORKDIR is the stack $container." >&2
  echo "Set SUPABASE_WORKDIR to the folder of the stack you mean." >&2
  exit 1
fi
export SUPABASE_DB_CONTAINER="$container"

if ! docker inspect -f '{{.State.Running}}' "$SUPABASE_DB_CONTAINER" 2>/dev/null | grep -q true; then
  echo "Database container $SUPABASE_DB_CONTAINER is not running." >&2
  echo "Start the local stack (infra/start-local.sh) or run npm run test:db:clean." >&2
  exit 1
fi

port="$(docker port "$SUPABASE_DB_CONTAINER" 5432/tcp | sed -n '1s/.*://p')"
if [ -z "$port" ]; then
  echo "$SUPABASE_DB_CONTAINER publishes no Postgres port." >&2
  exit 1
fi
db_url="postgresql://postgres:postgres@127.0.0.1:$port/postgres"
if [ -n "${SUPABASE_DB_URL:-}" ] && [ "$SUPABASE_DB_URL" != "$db_url" ]; then
  echo "SUPABASE_DB_URL is not $SUPABASE_DB_CONTAINER's URL ($db_url). Leave it unset." >&2
  exit 1
fi
export SUPABASE_DB_URL="$db_url"
# The Node tests connect with this URL; libpq-style variables must not add to it.
unset PGHOST PGHOSTADDR PGPORT PGDATABASE PGUSER PGPASSWORD PGSERVICE PGSERVICEFILE PGOPTIONS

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

gen_types() {
  supabase gen types typescript --local --schema public --workdir "$SUPABASE_WORKDIR"
}

# The committed types must be what this database generates.
check_types() {
  local fresh
  fresh="$(mktemp)"
  # This step downloads one more image. The CLI's own registry sometimes refuses
  # GitHub's machines ("Data limit exceeded"), so ask Docker Hub before failing.
  if ! gen_types > "$fresh" 2> "$fresh.err" &&
    ! SUPABASE_INTERNAL_IMAGE_REGISTRY=docker.io gen_types > "$fresh" 2>> "$fresh.err"; then
    cat "$fresh.err"
    rm -f "$fresh" "$fresh.err"
    return 1
  fi
  if diff -u "$FRONTEND/infra/supabase/database.types.ts" "$fresh"; then
    rm -f "$fresh" "$fresh.err"
    return 0
  fi
  rm -f "$fresh" "$fresh.err"
  echo "infra/supabase/database.types.ts is out of date: run npm run db:types"
  return 1
}

run db-checks.sql psql_file "$SCRIPTS/db-checks.sql"
for file in "$SCRIPTS"/smoke-test-*.sql; do
  run "$(basename "$file")" psql_file "$file"
done
run smoke-test-projects-concurrency.ts \
  bash -c "cd '$FRONTEND' && npx --no-install tsx scripts/smoke-test-projects-concurrency.ts"
# These need the stack's API and Storage too, not only its database.
api_env="$(supabase status -o env --workdir "$SUPABASE_WORKDIR" 2>/dev/null || true)"
api_url="$(echo "$api_env" | sed -n 's/^API_URL="\(.*\)"$/\1/p')"
service_key="$(echo "$api_env" | sed -n 's/^SERVICE_ROLE_KEY="\(.*\)"$/\1/p')"
if [ -n "$api_url" ] && [ -n "$service_key" ] && curl -sf -o /dev/null "$api_url/storage/v1/status"; then
  run concurrency-test-engine-results.ts \
    env SUPABASE_URL="$api_url" SUPABASE_SERVICE_ROLE_KEY="$service_key" \
    bash -c "cd '$FRONTEND' && npx --no-install tsx --conditions=react-server scripts/concurrency-test-engine-results.ts"
  run concurrency-test-first-sign-in.ts \
    env SUPABASE_URL="$api_url" SUPABASE_SERVICE_ROLE_KEY="$service_key" \
    bash -c "cd '$FRONTEND' && npx --no-install tsx --conditions=react-server scripts/concurrency-test-first-sign-in.ts"
else
  printf '%-48s%s\n' "engine-results and first-sign-in" "SKIPPED (the API and Storage are not running)"
  # On your own machine a part of the stack may be off; in CI it means they were not tested.
  if [ -n "${CI:-}" ]; then failures+=("tests that need the API and Storage"); fi
fi
for file in "$SCRIPTS"/concurrency-test-*.sh; do
  run "$(basename "$file")" bash "$file"
done
run database.types.ts check_types

if [ ${#failures[@]} -gt 0 ]; then
  echo
  echo "${#failures[@]} failed: ${failures[*]}"
  exit 1
fi
echo
echo "All database tests passed."
