#!/usr/bin/env bash
# Builds a throwaway Supabase stack from the migrations, runs the database tests
# against it (scripts/test-db.sh), then removes it.
#
# The stack runs from a temp copy of infra/supabase with its own project id and
# ports (553xx), so it never touches the developer's own stack. The copy leaves
# out .temp (the hosted link) and .env, switches off WorkOS (the SQL tests set
# their own JWT claims) and the seed, so it needs no secrets.
#
#   npm run test:db:clean
#   DB_CATALOGUE=/tmp/build-a.csv npm run test:db:clean   # also write the catalogue
#   DB_MAJOR=17 DB_CATALOGUE=... npm run test:db:clean     # Postgres 17, catalogue only
set -euo pipefail

SCRIPTS="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$SCRIPTS/../.." && pwd)"
PROJECT_ID="transcription-app-testdb"
WORK="$(mktemp -d)"

cleanup() {
  supabase stop --no-backup --workdir "$WORK" >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

mkdir -p "$WORK/supabase"
cp "$REPO/infra/supabase/config.toml" "$WORK/supabase/"
cp -R "$REPO/infra/supabase/migrations" "$WORK/supabase/"

python3 - "$WORK/supabase/config.toml" "$PROJECT_ID" <<'PY'
import os, re, sys
path, project_id = sys.argv[1], sys.argv[2]
text = open(path).read()
text = re.sub(r'^project_id = ".*"$', f'project_id = "{project_id}"', text, flags=re.M)
text = re.sub(r'\b543(\d\d)\b', r'553\1', text)
# DB_MAJOR overrides the Postgres major version (hosted runs 17). The local
# 17.6.1.106 image's supautils crashes the server when a role calls a function
# it may not execute, which several smoke tests do on purpose, so the tests
# stay on the config's version; DB_MAJOR=17 is for catalogue comparisons.
major = os.environ.get('DB_MAJOR')
if major:
    text, count = re.subn(r'^major_version = \d+$', f'major_version = {major}', text, flags=re.M)
    if count != 1:
        sys.exit('test-db-clean: could not set major_version in config.toml')
# Sections switched off in the copy: WorkOS (needs WORKOS_ISSUER_URL), the seed
# (needs the test account), and services the tests don't use.
for section in ('auth.third_party.workos', 'db.seed', 'studio', 'inbucket'):
    pattern = rf'(^\[{re.escape(section)}\]\n(?:(?!\[).*\n)*?)enabled = true'
    text, count = re.subn(pattern, r'\1enabled = false', text, flags=re.M)
    if count != 1:
        sys.exit(f'test-db-clean: could not switch off [{section}] in config.toml')
open(path, 'w').write(text)
PY

echo "Starting a throwaway stack ($PROJECT_ID) from $(ls "$WORK/supabase/migrations" | wc -l | tr -d ' ') migrations..."
if ! supabase start --workdir "$WORK" \
  -x studio,imgproxy,mailpit,edge-runtime,logflare,vector,supavisor,postgres-meta \
  > "$WORK/start.log" 2>&1; then
  cat "$WORK/start.log" >&2
  exit 1
fi

export SUPABASE_DB_CONTAINER="supabase_db_$PROJECT_ID"
export SUPABASE_DB_URL="postgresql://postgres:postgres@127.0.0.1:55322/postgres"

if [ -n "${DB_CATALOGUE:-}" ]; then
  docker exec -i "$SUPABASE_DB_CONTAINER" psql -U postgres -d postgres -X --csv -v ON_ERROR_STOP=1 \
    < "$SCRIPTS/db-catalogue.sql" > "$DB_CATALOGUE"
  echo "Catalogue written to $DB_CATALOGUE ($(wc -l < "$DB_CATALOGUE" | tr -d ' ') rows)"
fi

if [ -n "${DB_MAJOR:-}" ]; then
  echo "DB_MAJOR is set: catalogue only, tests skipped (see the note on supautils above)."
  exit 0
fi

bash "$SCRIPTS/test-db.sh"
