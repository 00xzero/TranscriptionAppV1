#!/usr/bin/env bash
# Builds a throwaway Supabase stack from the migrations, runs the database tests
# against it (scripts/test-db.sh), then removes it.
#
# The stack runs from a temp copy of infra/supabase with its own project id and
# ports (553xx), so it never touches the developer's own stack. The copy leaves
# out .temp (the hosted link) and .env, runs hosted's Postgres and Storage
# builds, and switches off WorkOS (the SQL tests set their own JWT claims) and the seed,
# so it needs no secrets.
#
#   npm run test:db:clean
#   DB_CATALOGUE=/tmp/build-a.csv npm run test:db:clean   # also write the catalogue
#   DB_POSTGRES_VERSION=15.8.1.085 npm run test:db:clean   # another Postgres build
#   DB_STORAGE_VERSION=v1.54.1 npm run test:db:clean       # another Storage build
set -euo pipefail

SCRIPTS="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$SCRIPTS/../.." && pwd)"
PROJECT_ID="transcription-app-testdb"
WORK="$(mktemp -d)"

cleanup() {
  # GitHub throws the whole machine away.
  if [ -n "${GITHUB_ACTIONS:-}" ]; then return; fi
  supabase stop --no-backup --workdir "$WORK" >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

mkdir -p "$WORK/supabase"
cp "$REPO/infra/supabase/config.toml" "$WORK/supabase/"
cp -R "$REPO/infra/supabase/migrations" "$WORK/supabase/"
# The image the CLI starts comes from .temp/postgres-version. Pin hosted's
# build: the newer 17.6.1.106 image's supautils crashes the server whenever a
# role calls a function it may not execute, which several smoke tests do on
# purpose; hosted's build answers "permission denied". Update this when hosted
# is upgraded (infra/supabase/.temp/postgres-version on a linked checkout).
POSTGRES_VERSION="${DB_POSTGRES_VERSION:-17.6.1.063}"
mkdir -p "$WORK/supabase/.temp"
printf '%s' "$POSTGRES_VERSION" > "$WORK/supabase/.temp/postgres-version"
# Hosted's Storage too: the media upload policies depend on when Storage checks
# them. Update it the same way (.temp/storage-version on a linked checkout).
STORAGE_VERSION="${DB_STORAGE_VERSION:-v1.80.2}"
printf '%s' "$STORAGE_VERSION" > "$WORK/supabase/.temp/storage-version"

python3 - "$WORK/supabase/config.toml" "$PROJECT_ID" "${POSTGRES_VERSION%%.*}" <<'PY'
import re, sys
path, project_id, major = sys.argv[1], sys.argv[2], sys.argv[3]
text = open(path).read()
text = re.sub(r'^project_id = ".*"$', f'project_id = "{project_id}"', text, flags=re.M)
text = re.sub(r'\b543(\d\d)\b', r'553\1', text)
# Build on the pinned Postgres (POSTGRES_VERSION above: hosted's by default),
# whatever the developer's own stack uses.
text, count = re.subn(r'^major_version = \d+$', f'major_version = {major}', text, flags=re.M)
if count != 1:
    sys.exit('test-db-clean: could not set major_version in config.toml')
# Sections switched off in the copy: WorkOS (needs WORKOS_ISSUER_URL), the seed
# (needs the test account), and services the tests don't use.
for section in ('auth.third_party.workos', 'db.seed', 'studio', 'local_smtp'):
    pattern = rf'(^\[{re.escape(section)}\]\n(?:(?!\[).*\n)*?)enabled = true'
    text, count = re.subn(pattern, r'\1enabled = false', text, flags=re.M)
    if count != 1:
        sys.exit(f'test-db-clean: could not switch off [{section}] in config.toml')
open(path, 'w').write(text)
PY

echo "Starting a throwaway stack ($PROJECT_ID, Postgres $POSTGRES_VERSION, Storage $STORAGE_VERSION) from $(ls "$WORK/supabase/migrations" | wc -l | tr -d ' ') migrations..."
if ! supabase start --workdir "$WORK" \
  -x studio,imgproxy,mailpit,edge-runtime,logflare,vector,supavisor,postgres-meta \
  > "$WORK/start.log" 2>&1; then
  cat "$WORK/start.log" >&2
  exit 1
fi

export SUPABASE_WORKDIR="$WORK"
export SUPABASE_DB_CONTAINER="supabase_db_$PROJECT_ID"
unset SUPABASE_DB_URL  # test-db.sh builds it from the container

if [ -n "${DB_CATALOGUE:-}" ]; then
  docker exec -i "$SUPABASE_DB_CONTAINER" psql -U postgres -d postgres -X --csv -v ON_ERROR_STOP=1 \
    < "$SCRIPTS/db-catalogue.sql" > "$DB_CATALOGUE"
  echo "Catalogue written to $DB_CATALOGUE ($(wc -l < "$DB_CATALOGUE" | tr -d ' ') rows)"
fi

bash "$SCRIPTS/test-db.sh"
